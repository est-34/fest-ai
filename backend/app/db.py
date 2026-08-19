from psycopg import Connection

Params = tuple | list | dict


def one(connection: Connection, sql: str, params: Params = ()) -> dict | None:
    return connection.execute(sql, params).fetchone()
