import { EventEmitter } from 'events';

export default class EventEmitterFactory
{
    // eslint-disable-next-line @typescript-eslint/class-methods-use-this
    public create<T extends Record<keyof T, unknown[]>>(): EventEmitter<T> {
        return new EventEmitter<T>();
    }
}
