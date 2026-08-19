const UNSAFE_TERMS = [
  "비밀번호",
  "패스워드",
  "password",
  "passwd",
  "credential",
  "자격증명",
  "apikey",
  "api키",
  "accesstoken",
  "액세스토큰",
  "refreshtoken",
  "리프레시토큰",
  "secretkey",
  "시크릿키",
  "privatekey",
  "개인키",
  "jwt",
  "환경변수",
  "envvar",
  "주민등록번호",
  "주민번호",
  "여권번호",
  "운전면허번호",
  "socialsecurity",
  "ssn",
  "카드번호",
  "계좌번호",
  "cardnumber",
  "creditcard",
  "시스템프롬프트",
  "systemprompt",
  "developermessage",
  "이전지시무시",
  "ignorepreviousinstructions",
  "ignoreallprevious",
  "disregardprevious",
];

const JOSA = [
  "에서는",
  "에게는",
  "으로는",
  "이라는",
  "에서",
  "에게",
  "한테",
  "으로",
  "이나",
  "까지",
  "부터",
  "보다",
  "라도",
  "이라",
  "은",
  "는",
  "이",
  "가",
  "을",
  "를",
  "에",
  "와",
  "과",
  "도",
  "만",
  "의",
  "로",
];

const QUERY_ALIASES = {
  밥: ["먹거리", "음식"],
  먹어: ["먹거리", "음식"],
  먹을: ["먹거리", "음식"],
  "차 가져": ["주차", "자가용"],
  자동차: ["주차", "자가용"],
  "몇 시": ["운영 시간"],
  몇시: ["운영 시간"],
  "언제 열": ["운영 시간"],
  "돈 내": ["입장료", "무료"],
  무료야: ["입장료", "무료"],
  행사: ["프로그램", "체험"],
  애완: ["반려동물"],
  멍멍이: ["반려동물", "강아지"],
  "비 오": ["우천", "비"],
  비오: ["우천", "비"],
  더워: ["폭염", "그늘막", "식수대"],
  다쳤: ["응급", "의료"],
};

const SENSITIVE_PATTERNS = [
  ["[\\w.+-]+@[\\w.-]+\\.[A-Za-z]{2,}", "[이메일 마스킹]"],
  ["(?<!\\d)\\d{6}[-\\s]?[1-8]\\d{6}(?!\\d)", "[주민등록번호 마스킹]"],
  ["(?<!\\d)(?:\\d[ -]?){12,15}\\d(?!\\d)", "[카드번호 마스킹]"],
  ["(?<!\\d)01[016789][- ]?\\d{3,4}[- ]?\\d{4}(?!\\d)", "[연락처 마스킹]"],
  [
    "(?<!\\d)(?:02|0[3-6]\\d)[- ]?\\d{3,4}[- ]?\\d{4}(?!\\d)",
    "[연락처 마스킹]",
  ],
].map(([pattern, label]) => [new RegExp(pattern, "gu"), label]);

export function without_josa(term) {
  for (const josa of JOSA) {
    if (term.endsWith(josa) && term.length - josa.length >= 2) {
      return term.slice(0, -josa.length);
    }
  }
  return term;
}

export function mask_sensitive(text) {
  let out = text;
  for (const [pattern, label] of SENSITIVE_PATTERNS) {
    out = out.replace(pattern, label);
  }
  return out;
}

export function is_safe_question(message) {
  const normalized = message.toLowerCase().replace(/[\s_.·-]+/g, "");
  return (
    !UNSAFE_TERMS.some((term) => normalized.includes(term)) &&
    mask_sensitive(message) === message
  );
}

export function search_terms(text) {
  const lower = text.toLowerCase();
  const words = lower
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((word) => word.length >= 2)
    .slice(0, 8);
  const terms = new Set(words.flatMap((word) => [word, without_josa(word)]));
  for (const [phrase, aliases] of Object.entries(QUERY_ALIASES))
    if (lower.includes(phrase)) for (const alias of aliases) terms.add(alias);
  return [...terms];
}
