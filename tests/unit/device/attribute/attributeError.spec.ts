import { describe, expect, it } from 'vitest';
import { Type } from '@sinclair/typebox';
import { errorsAffecting, readOnlyErrors } from '../../../../src/device/attribute/attributeError.js';
import { readOnlyProperty } from '../../../../src/device/attribute/attributeSchema.js';

describe('errorsAffecting', () => {
    function pathsAffecting(sent: Record<string, unknown>, paths: string[]): string[] {
        return errorsAffecting(sent, paths.map(path => ({ path, message: 'is wrong' }))).map(({ path }) => path);
    }

    it('keeps errors about a sent value, a value in it and an object it is in', () => {
        const paths = ['', '/powerChannels', '/powerChannels/1', '/powerChannels/1/a'];

        expect(pathsAffecting({ powerChannels: { 1: 50 } }, paths)).toStrictEqual(paths);
    });

    it('drops errors about values that were not sent', () => {
        expect(pathsAffecting({ powerChannels: { 1: 50 } }, ['/level', '/powerChannels/2', '/powerChannels/10', '/powerChannelsOld'])).toStrictEqual([]);
    });

    it('follows neither arrays nor empty objects', () => {
        expect(pathsAffecting({ list: [1], group: {} }, ['/list/0', '/group/level', '/level'])).toStrictEqual(['/list/0', '/group/level']);
    });
});

describe('readOnlyErrors', () => {
    const schema = Type.Object({
        level: Type.Integer(),
        battery: readOnlyProperty(Type.Integer()),
        group: Type.Object({ level: Type.Integer(), battery: readOnlyProperty(Type.Integer()) }),
    });

    it('reports read-only values, also nested ones', () => {
        const values = { level: 1, battery: 50, group: { level: 1, battery: 50 } };

        expect(readOnlyErrors({ schema, values })).toStrictEqual([
            { path: '/battery', message: 'must not be written (read-only)' },
            { path: '/group/battery', message: 'must not be written (read-only)' },
        ]);
    });

    it('ignores unknown and undefined values', () => {
        const values = { toString: 1, unknown: 1, battery: undefined, group: { battery: undefined } };

        expect(readOnlyErrors({ schema, values })).toStrictEqual([]);
    });
});
