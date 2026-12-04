type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export const createLogger = (namespace: string) => {
  const log = (level: LogLevel, message: string, context?: unknown) => {
    const line = `${new Date().toISOString()} [${level.toUpperCase()}] [${namespace}] ${message}`;
    console[level](line, ...(context === undefined ? [] : [context]));
  };

  return {
    debug: (message: string, context?: unknown) => log('debug', message, context),
    info: (message: string, context?: unknown) => log('info', message, context),
    warn: (message: string, context?: unknown) => log('warn', message, context),
    error: (message: string, context?: unknown) => log('error', message, context)
  };
};
