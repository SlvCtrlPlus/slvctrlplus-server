import { describe, expect, it } from 'vitest';
import { ValuePointer } from '@sinclair/typebox/value';
import { pointerTo } from '../../../src/util/jsonPointer.js';

describe('pointerTo', () => {
    it.each([
        { key: 'level', path: undefined, expected: '/level' },
        { key: '1', path: '/powerChannels', expected: '/powerChannels/1' },
        { key: 'a/b', path: undefined, expected: '/a~1b' },
        { key: 'a~b', path: undefined, expected: '/a~0b' },
        { key: '~1', path: undefined, expected: '/~01' },
    ])('points to $key in $path', ({ key, path, expected }) => {
        const pointer = pointerTo(key, path);

        expect(pointer).toBe(expected);
        expect([...ValuePointer.Format(pointer)].at(-1)).toBe(key);
    });
});
