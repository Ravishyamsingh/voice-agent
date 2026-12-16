type LogLevel = "debug" | "info" | "warn" | "error";

const LEVELS: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface Logger {
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

function serializeError(value: unknown): unknown {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  return value;
}

export function createLogger(level: LogLevel): Logger {
  const threshold = LEVELS[level];

  function write(entryLevel: LogLevel, message: string, fields?: Record<string, unknown>) {
    if (LEVELS[entryLevel] < threshold) return;
    const line = {
      level: entryLevel,
      time: new Date().toISOString(),
      message,
      ...fields,
    };
    const serialized = JSON.stringify(line, (_key, value) => serializeError(value));
    if (entryLevel === "error") {
      console.error(serialized);
    } else if (entryLevel === "warn") {
      console.warn(serialized);
    } else {
      console.log(serialized);
    }
  }

  return {
    debug: (message, fields) => write("debug", message, fields),
    info: (message, fields) => write("info", message, fields),
    warn: (message, fields) => write("warn", message, fields),
    error: (message, fields) => write("error", message, fields),
  };
}
