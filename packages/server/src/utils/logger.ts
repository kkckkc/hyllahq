import { currentRequestId } from './requestContext';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogThreshold = LogLevel | 'silent';
export type LogFormat = 'json' | 'text';

const levelOrder: Record<LogThreshold, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  silent: 4
};

const settings: { level: LogThreshold; format: LogFormat } = {
  level: 'info',
  format: 'text'
};

/** Called once at startup with the values from the server config */
export const configureLogger = (options: Partial<typeof settings>) => {
  Object.assign(settings, options);
};

const serializeContext = (context: unknown): unknown =>
  context instanceof Error
    ? { name: context.name, message: context.message, stack: context.stack }
    : context;

export const createLogger = (namespace: string) => {
  const log = (level: LogLevel, message: string, context?: unknown) => {
    if (levelOrder[level] < levelOrder[settings.level]) return;
    const requestId = currentRequestId();
    if (settings.format === 'json') {
      const write = level === 'error' || level === 'warn' ? console.error : console.log;
      write(
        JSON.stringify({
          time: new Date().toISOString(),
          level,
          ns: namespace,
          msg: message,
          ...(requestId ? { requestId } : {}),
          ...(context === undefined ? {} : { context: serializeContext(context) })
        })
      );
      return;
    }
    const prefix = requestId ? ` [${requestId}]` : '';
    const line = `${new Date().toISOString()} [${level.toUpperCase()}] [${namespace}]${prefix} ${message}`;
    console[level](line, ...(context === undefined ? [] : [context]));
  };

  return {
    debug: (message: string, context?: unknown) => log('debug', message, context),
    info: (message: string, context?: unknown) => log('info', message, context),
    warn: (message: string, context?: unknown) => log('warn', message, context),
    error: (message: string, context?: unknown) => log('error', message, context)
  };
};
