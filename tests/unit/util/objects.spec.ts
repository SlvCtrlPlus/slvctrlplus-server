import { describe, expect, it } from 'vitest';
import { deepMerge } from '../../../src/util/objects.js';

describe('deepMerge', () => {
    it('merges nested objects', () => {
        expect(deepMerge({ a: { b: 1, c: 2 }, d: 3 }, { a: { b: 4 }, e: 5 })).toStrictEqual({ a: { b: 4, c: 2 }, d: 3, e: 5 });
    });

    it.each([
        { name: 'scalars', target: { a: 1 }, source: { a: 2 }, expected: { a: 2 } },
        { name: 'arrays', target: { a: [1, 2] }, source: { a: [3] }, expected: { a: [3] } },
        { name: 'an object by a scalar', target: { a: { b: 1 } }, source: { a: null }, expected: { a: null } },
        { name: 'a missing target', target: undefined, source: { a: 1 }, expected: { a: 1 } },
    ])('replaces $name', ({ target, source, expected }) => {
        expect(deepMerge(target, source)).toStrictEqual(expected);
    });

    it('skips undefined', () => {
        expect(deepMerge({ a: 1 }, { a: undefined })).toStrictEqual({ a: 1 });
    });

    it('keeps __proto__ as a normal key', () => {
        const source: unknown = JSON.parse('{"__proto__":{"a":1}}');

        const merged = deepMerge({ b: 2 }, source);

        expect(Object.keys(Object(merged))).toStrictEqual(['b', '__proto__']);
        expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    });

    it('does not change its inputs', () => {
        const target = { a: { b: 1 } };
        const source = { a: { c: 2 } };

        deepMerge(target, source);

        expect(target).toStrictEqual({ a: { b: 1 } });
        expect(source).toStrictEqual({ a: { c: 2 } });
    });
});
