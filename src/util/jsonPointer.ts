/** JSON pointer of `key` in the object at `path`, e.g. `/powerChannels/1`. `/` and `~` in the key are escaped. */
export const pointerTo = (key: string, path = ''): string => `${path}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`;
