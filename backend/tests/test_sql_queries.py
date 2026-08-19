import re
from pathlib import Path

# 캐스트 없는 파라미터를 IS NULL과 비교하면 Postgres가 타입을 정하지 못한다.
# 위치 인자(%s)와 이름 인자(%(name)s) 둘 다 막는다.
UNTYPED_NULL_CHECK = re.compile(r"%(\([a-z_]+\))?s IS NULL")


def test_nullable_sql_parameters_have_explicit_types():
    assert not [
        path
        for path in [*Path("app").rglob("*.py"), *Path("../frontend/src/server").rglob("*.mjs")]
        if UNTYPED_NULL_CHECK.search(path.read_text())
    ]
