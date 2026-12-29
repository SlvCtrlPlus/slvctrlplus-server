export type JsonObject = { [key: string]: JsonValue };

export type JsonValue =
    | null
    | boolean
    | number
    | string
    | JsonValue[]
    | JsonObject;

export type AllOrNone<T> = (T & {}) | Partial<Record<keyof T, never>>;

export type DropFirst<T extends unknown[]> = T extends [unknown, ...infer R] ? R : [];

export type Nullable<T> = T | null;

/** `T` without its `readonly`s (only of its direct properties). */
export type Mutable<T> = { -readonly [K in keyof T]: T[K] };
