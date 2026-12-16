export type UserErrorCode =
  | 'USER_ERROR'
  | 'INVALID_PROJECT_CONFIG'
  | 'INVALID_PORT'
  | 'CLI_USAGE'
  | 'CLI_VERSION'
  | 'CLI_INIT'
  | 'DEV_SERVER_START_FAILED'
  | 'INVALID_ROUTE_PATH'
  | 'INVALID_PROJECT_TREE'
  | 'INVALID_HTML'
  | 'LAYOUT_COMPOSITION'
  | 'CSS_PROCESSING'
  | 'PROJECT_READ_FAILED'
  | 'BUILD_OUTPUT_CONFLICT'
  | 'BUILD_LOCKED'
  | 'BUILD_RECOVERY'
  | 'BUILD_INPUT_CHANGED'
  | 'BUILD_FAILED';

export interface UserErrorOptions extends ErrorOptions {
  readonly code?: UserErrorCode;
  readonly context?: Readonly<Record<string, string>>;
}

export class UserError extends Error {
  readonly code: UserErrorCode;
  readonly context: Readonly<Record<string, string>>;

  constructor(message: string, options?: UserErrorOptions) {
    super(message, options);
    this.name = 'UserError';
    this.code = options?.code ?? 'USER_ERROR';
    this.context = Object.freeze({ ...options?.context });
  }
}
