import { z } from "zod";

export const camel = (key) =>
  key.replace(/_([a-z0-9]?)/g, (_, letter) => letter.toUpperCase());

export const timestamp = z.iso.datetime({ offset: true, local: true });

// 입력 필드만 변환하고 사용자가 작성한 JSON의 키는 그대로 둔다.
export function model(fields) {
  const entries = Object.entries(fields);
  const names = entries.map(([name]) => [name, camel(name)]);
  return z
    .preprocess(
      (value) => {
        if (!value || typeof value !== "object" || Array.isArray(value))
          return value;
        const copy = { ...value };
        for (const [name, alias] of names)
          if (
            name !== alias &&
            Object.hasOwn(copy, name) &&
            !Object.hasOwn(copy, alias)
          ) {
            copy[alias] = copy[name];
            delete copy[name];
          }
        return copy;
      },
      z.strictObject(
        Object.fromEntries(entries.map(([key, field]) => [camel(key), field])),
      ),
    )
    .transform((value) =>
      Object.fromEntries(names.map(([key, alias]) => [key, value[alias]])),
    );
}

export function validRange({ starts_at, ends_at }) {
  return !starts_at || !ends_at || Date.parse(starts_at) < Date.parse(ends_at);
}

export const ReviewIn = model({
  decision: z.enum(["APPROVED", "REJECTED"]),
  comment: z.string().max(2000).nullable().default(null),
});
