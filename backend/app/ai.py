"""Alan 오픈 API 연동.

호출부는 실패를 신경 쓰지 않는다. `briefing()`은 실패하면 None을 돌려주고,
호출부는 이미 가지고 있는 규칙 기반 문장을 그대로 쓴다.
"""

import json
import logging
import re
import threading
import time

import httpx
from psycopg import Error as DatabaseError

from app.config import settings
from app.coordination import CoordinationBusy, alan_guard
from app.preprocessing import cap_context_size, select_context_for_question

logger = logging.getLogger(__name__)

PLACEHOLDER_KEYS = {"", "your_alan_api_key_here", "changeme", "replace_me"}

RISK_INSTRUCTION = (
    "아래 검증된 축제 운영 위험 정보만 사용해 운영자용 한국어 요약을 정확히 한 문장으로 쓰세요. "
    "점수, 이름, 연락처, 개인정보, 확인되지 않은 원인을 새로 만들지 마세요."
)
ESG_INSTRUCTION = (
    "아래 검증된 ESG 정보만 사용해 운영자 대시보드용 한국어 브리핑을 정확히 한 문장으로 쓰세요. "
    "가장 중요한 상태와 필요한 조치 하나만 언급하고, 새로운 수치를 만들거나 계산하지 마세요."
)
VISITOR_INSTRUCTION = (
    "방문객의 질문에 아래 승인된 축제 정보만 사용해 친절하고 간결한 한국어로 답하세요. "
    "정보에 없는 사실은 추측하지 말고, 웹이나 이전 대화의 정보는 사용하지 마세요."
)
FESTIVAL_CONTEXT_INSTRUCTION = (
    "당신은 지역축제 방문객 안내 도우미입니다. 아래 festival_context에 들어 있는 검증된 운영 "
    "데이터만 사용해 방문객 질문에 자연스러운 한국어로 답하세요.\n"
    "규칙:\n"
    "- festival_context에 있는 사실만 답하고, 수치나 시각을 새로 만들거나 추측하지 마세요.\n"
    "- 여러 시점의 혼잡 데이터가 있으면 가장 최신 값과 추세(trend)를 함께 언급하세요.\n"
    "- 안전/운영 질문에는 해결되지 않은(unresolved) 이슈를 우선 사용하세요.\n"
    "- 일정 질문에는 변경 이력이 있으면 변경된 시각을 사용하세요.\n"
    "- ESG 질문에는 현재값(current)과 목표(target)를 함께 비교해 답하세요.\n"
    "- 시설 질문에는 실제 facilities 목록에 있는 곳만 안내하세요.\n"
    "- 질문에 답할 근거가 festival_context에 없으면 모른다고 말하고 현장 안내데스크 이용을 "
    "권하세요. 개인정보, 원본 DB 행, 내부 식별자는 언급하지 마세요."
)


class AIUnavailable(RuntimeError):
    pass


class AIBusy(AIUnavailable):
    """다른 요청이 공유 client_id를 쓰는 중."""


BREAKER_THRESHOLD = 3
BREAKER_COOLDOWN_SECONDS = 60
_breaker = {"failures": 0, "open_until": 0.0}
_alan_lock = threading.Lock()
# shortcut: 프로세스 메모리 캐시, replica가 여러 개면 공유 캐시(Redis)로 교체.
_briefing_cache: dict[tuple[str, tuple[str, ...]], tuple[float, str]] = {}


def reset_breaker() -> None:
    _breaker.update(failures=0, open_until=0.0)
    _briefing_cache.clear()


def briefing(instruction: str, context: list[str]) -> str | None:
    """한 문장 브리핑. 비활성·미설정·오류·타임아웃·회로 차단이면 None."""
    if not settings.external_ai_enabled:
        return None
    if time.monotonic() < _breaker["open_until"]:
        return None
    key = (instruction, tuple(context))
    cached = _briefing_cache.get(key)
    if cached and time.monotonic() < cached[0]:
        return cached[1]
    try:
        answer = one_sentence(ask(prompt(instruction, context)))
    except AIBusy:
        return None
    except (AIUnavailable, httpx.HTTPError, ValueError) as error:
        _breaker["failures"] += 1
        if _breaker["failures"] >= BREAKER_THRESHOLD:
            _breaker["open_until"] = time.monotonic() + BREAKER_COOLDOWN_SECONDS
            _breaker["failures"] = 0
            logger.warning(
                "외부 AI 연속 실패로 %s초 동안 호출을 건너뜁니다.",
                BREAKER_COOLDOWN_SECONDS,
            )
        logger.warning("외부 AI 브리핑 실패, 규칙 기반 문장을 사용합니다: %s", error)
        return None
    _breaker["failures"] = 0
    now = time.monotonic()
    for stale in [k for k, (expires, _) in _briefing_cache.items() if expires <= now]:
        del _briefing_cache[stale]
    _briefing_cache[key] = (now + settings.briefing_cache_seconds, answer)
    return answer


def grounded_answer(question: str, sources: list[dict]) -> str | None:
    if not sources:
        return None
    context = [
        " | ".join(
            filter(
                None,
                (
                    source["body"].get("title"),
                    source["body"].get("summary"),
                    source["body"].get("description"),
                    source["body"].get("text"),
                ),
            )
        )
        for source in sources
    ]
    return briefing(f"{VISITOR_INSTRUCTION}\n\n방문객 질문: {question}", context)


def answer_with_festival_context(question: str, festival_context: dict) -> str | None:
    """실시간 운영 데이터(festival_context)로 방문객 질문에 답한다."""
    if not settings.external_ai_enabled:
        return None
    try:
        narrowed = select_context_for_question(question, festival_context)
        narrowed = cap_context_size(narrowed)
        content = json.dumps(narrowed, ensure_ascii=False, default=str, sort_keys=True)
        return ask_festival_context(question, content)
    except (AIUnavailable, httpx.HTTPError, ValueError, TypeError, AttributeError) as error:
        logger.warning(
            "외부 AI 축제 컨텍스트 답변 실패, 기존 fallback 경로를 사용합니다: %s",
            error,
        )
        return None


def ask_festival_context(question: str, context_json: str) -> str:
    return one_sentence(
        ask(
            f"{FESTIVAL_CONTEXT_INSTRUCTION}\n\n방문객 질문:\n{question}\n\nfestival_context:\n{context_json}"
        )
    )


def ask(content: str) -> str:
    if settings.alan_client_id.strip() in PLACEHOLDER_KEYS:
        raise AIUnavailable("ALAN_CLIENT_ID가 설정되지 않았습니다.")
    if not _alan_lock.acquire(timeout=settings.alan_lock_wait_seconds):
        raise AIBusy("다른 요청이 Alan을 사용 중입니다.")
    try:
        with alan_guard():
            reset_state()
            data = request({"content": content, "client_id": settings.alan_client_id})
    except CoordinationBusy as error:
        raise AIBusy(str(error)) from error
    except DatabaseError as error:
        raise AIUnavailable("AI 세션 잠금 저장소에 연결할 수 없습니다.") from error
    finally:
        _alan_lock.release()
    answer = data.get("answer")
    if not isinstance(answer, str) or not answer.strip():
        raise AIUnavailable("Alan이 빈 답변을 반환했습니다.")
    return answer.strip()


def reset_state() -> None:
    url = settings.alan_question_url.rsplit("/question", 1)[0] + "/reset-state"
    try:
        with httpx.Client(timeout=timeout()) as client:
            response = client.request(
                "DELETE",
                url,
                json={"client_id": settings.alan_client_id},
            )
        if response.status_code == 404:
            return
        response.raise_for_status()
    except httpx.HTTPError as error:
        raise AIUnavailable(f"Alan 대화 상태 초기화에 실패했습니다: {error}") from error


def prompt(instruction: str, context: list[str]) -> str:
    lines = "\n".join(f"- {item}" for item in context)
    return (
        "당신은 지역축제 운영 보조입니다. 아래 검증된 정보만 사용하고 "
        "통계·일정·혼잡도·예약·민원·ESG 값을 지어내지 마세요. "
        "웹을 검색하지 말고 출처를 붙이지 마세요.\n\n"
        f"{instruction}\n\n검증된 정보:\n{lines}"
    )


def one_sentence(text: str) -> str:
    compact = re.sub(r"\s+", " ", text).strip()
    compact = re.sub(r"\[(?:출처|source)\d*\]\([^)]+\)", "", compact, flags=re.IGNORECASE)
    compact = compact.replace("**", "").replace("##", "").strip(" -*#\"'")
    end = re.search(r"(?<!\d)[.!?。](?!\d)", compact)
    return (compact[: end.end()] if end else compact[:220]).strip(" \"'")


def request(params: dict) -> dict:
    attempts = max(1, settings.alan_max_retries + 1)
    for attempt in range(1, attempts + 1):
        try:
            with httpx.Client(timeout=timeout()) as client:
                response = client.get(settings.alan_question_url, params=params)
            response.raise_for_status()
            data = response.json()
            if not isinstance(data, dict):
                raise AIUnavailable("Alan이 객체가 아닌 JSON을 반환했습니다.")
            return data
        except httpx.HTTPStatusError as error:
            detail = f"Alan이 오류 상태를 반환했습니다: {error.response.status_code} {error.response.text[:200]}"
            if error.response.status_code < 500:
                raise AIUnavailable(detail) from error
            backoff(attempt, attempts, detail, error)
        except httpx.HTTPError as error:
            backoff(attempt, attempts, str(error), error)
    raise AIUnavailable("Alan 요청이 실패했습니다.")


def backoff(attempt: int, attempts: int, detail: str, error: Exception) -> None:
    logger.warning("Alan 요청 실패 %s/%s: %s", attempt, attempts, detail)
    if attempt >= attempts:
        raise AIUnavailable(f"Alan 요청이 {attempts}회 모두 실패했습니다: {detail}") from error
    time.sleep(min(0.5 * attempt, 2.0))


def timeout() -> httpx.Timeout:
    return httpx.Timeout(
        connect=settings.alan_connect_timeout,
        read=settings.alan_read_timeout,
        write=settings.alan_connect_timeout,
        pool=settings.alan_connect_timeout,
    )
