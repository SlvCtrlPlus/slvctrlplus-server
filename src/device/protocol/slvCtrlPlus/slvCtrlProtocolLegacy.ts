import { Type } from '@sinclair/typebox';
import type { TObject, TProperties, TSchema } from '@sinclair/typebox';
import { rangeProperty, listProperty, intProperty, floatProperty, boolProperty, strProperty } from '../../attribute/attributeSchema.js';
import type {
    KeyValuePairs, Result,
    SlvCtrlProtocolMessage,
} from './slvCtrlProtocol.js';
import SlvCtrlProtocol from './slvCtrlProtocol.js';
import type { DecodeResult, InferMessage, InferResponse } from '../deviceProtocol.js';
import { hasExactLength } from '../../../util/typeUtils.js';

export default class SlvCtrlProtocolLegacy extends SlvCtrlProtocol
{
    public override encode(command: InferMessage<SlvCtrlProtocolMessage>): Buffer {
        let commandToSend = command.command;
        let commandArgs;

        if (['get', 'set'].includes(command.command)) {
            commandToSend = `${command.command}-${command.args[0]}`;
            commandArgs = command.args.slice(1);
        } else {
            commandArgs = command.args;
        }

        const argsToSend = commandArgs.map(arg => (typeof arg === 'boolean' ? Number(arg) : arg).toString());

        const argsSuffixed = argsToSend.length > 0 ? ` ${argsToSend.join(' ')}` : '';
        return Buffer.from(`${commandToSend}${argsSuffixed}`, 'utf-8');
    }

    public override decode(rawData: Buffer): DecodeResult<InferResponse<SlvCtrlProtocolMessage>> {
        const [command, data, result] = rawData.toString('utf-8').split(SlvCtrlProtocol.segmentSeparator);

        if (undefined === command || undefined === data) {
            return { error: { type: 'invalid_frame', reason: 'Mandatory segment missing' } };
        }

        const keyValuePairs: KeyValuePairs = {};
        const unparsedKeyValuePairs = data.split(SlvCtrlProtocol.attributeSeparator);

        if (command.startsWith('set-') && hasExactLength(unparsedKeyValuePairs, 1)) {
            [keyValuePairs.value] = unparsedKeyValuePairs;
        } else if (command === 'introduce' && hasExactLength(unparsedKeyValuePairs, SlvCtrlProtocol.introductionSegmentCount)) {
            [keyValuePairs.type, keyValuePairs.fw, keyValuePairs.protocol] = unparsedKeyValuePairs;
        } else {
            for (const foo of unparsedKeyValuePairs) {
                const [key, value] = foo.split(SlvCtrlProtocol.keyValueSeparator);

                if (undefined !== key && '' !== key && undefined !== value) {
                    keyValuePairs[key] = value;
                }
            }
        }

        return {
            message: {
                command: command,
                data: keyValuePairs,
                result: undefined === result ? { status: 'ok' } : SlvCtrlProtocolLegacy.parseResult(result),
            },
        };
    }

    public override parseAttributesSchema(responseData: KeyValuePairs): TObject {
        const properties: TProperties = {};

        // attributes;connected:ro[bool],adc:rw[bool],mode:rw[118-140],levelA:rw[0-99],levelB:rw[0-99]
        for (const [attrName, attrDef] of Object.entries(responseData)) {
            const property = SlvCtrlProtocolLegacy.parseAttributeDefinition(attrName, attrDef);

            if (undefined === property) {
                continue;
            }

            // Optional: values are unknown until the device reports them
            properties[attrName] = Type.Optional(property);
        }

        return Type.Object(properties, { additionalProperties: false });
    }

    private static parseAttributeDefinition(name: string, definition: string): TSchema | undefined {
        const re = /^(ro|rw|wo)\[(.+?)\]$/;
        const reResult = re.exec(definition);

        if (null === reResult || !hasExactLength(reResult, SlvCtrlProtocolLegacy.attributeSegmentCount)) {
            return undefined;
        }

        const [, modifier, value] = reResult;

        return SlvCtrlProtocol.applyModifier(modifier, SlvCtrlProtocolLegacy.parseAttributeType(name, value));
    }

    private static parseAttributeType(name: string, value: string): TSchema {
        const reRange = /^(\d+)-(\d+)$/;

        let result: RegExpExecArray | null;

        if ('bool' === value) {
            return boolProperty({ label: name });
        }

        if ('int' === value) {
            return intProperty({ label: name });
        }

        if ('float' === value) {
            return floatProperty({ label: name });
        }

        if ('str' === value) {
            return strProperty({ label: name });
        }

        if (null !== (result = reRange.exec(value)) && hasExactLength(result, SlvCtrlProtocol.rangeSegmentCount)) {
            const [, min, max] = result;

            return rangeProperty(intProperty({
                label: name,
            }), {
                min: parseInt(min, 10),
                max: parseInt(max, 10),
                incrementStep: 1,
            });
        }

        // Legacy protocol: remaining patterns are pipe-separated string lists
        const resultList = value.split('|');

        // also a single value is a list (with one choice), as on the device
        return listProperty(strProperty({ label: name }), {
            choices: resultList.map(v => ({ value: v, label: v })),
        });
    }

    private static parseResult(rawResult: string): Result
    {
        const [status, reason] = rawResult.split(',');

        const result: Result = { status: (status === 'ok' || status === 'error') ? status : 'unknown' };

        if (undefined !== reason) {
            result.reason = reason;
        }

        return result;
    }
}
