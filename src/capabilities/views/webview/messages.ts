/**
 * Checking what a page sends before anybody is handed it.
 *
 * The types of a {@link WebviewRpcSchema} hold both bundles to one contract while
 * they are compiled. What arrives is a message, which any script in the page can
 * post, and a state that an earlier version of the extension may have saved. A
 * protocol has a schema for each of these, and this is where they are applied:
 * between the RPC channel, which knows envelopes and no payloads, and the
 * handlers.
 */
import { describeIssues, toValidator } from '../../../foundation/commands/contract.js';
import type { Validator } from '../../../foundation/commands/contract.js';
import { frozenCopy } from '../../../foundation/internal/immutable.js';
import type { Logger } from '../../../foundation/logging/logger.js';
import { validationError } from '../../../foundation/operations/errors.js';
import type { StandardSchemaV1 } from '../../core/schema.js';
import type { WebviewRpc, WebviewRpcSchema } from './rpc.js';

/**
 * A schema for everything that the messages `S` let a page send, for
 * {@link defineWebviewProtocol}. A name whose type is `null`, `undefined` or `void`
 * carries nothing and has none. A field is left out when it would be empty.
 */
export interface WebviewProtocolChecks<S extends WebviewRpcSchema> {
  /** One for the `params` of each request that the extension answers. */
  readonly hostRequests: {
    readonly [
      K in keyof NonNullable<S['hostRequests']> as NonNullable<
        S['hostRequests']
      >[K]['params'] extends null | undefined | void
        ? never
        : K
    ]-?: StandardSchemaV1<unknown, NonNullable<S['hostRequests']>[K]['params']>;
  };
  /** One for each event that the page sends. */
  readonly webviewEvents: {
    readonly [
      K in keyof NonNullable<S['webviewEvents']> as NonNullable<S['webviewEvents']>[K] extends
        null | undefined | void
        ? never
        : K
    ]-?: StandardSchemaV1<unknown, NonNullable<S['webviewEvents']>[K]>;
  };
  /** One for the `result` of each request that the page answers. */
  readonly webviewRequests: {
    readonly [
      K in keyof NonNullable<S['webviewRequests']> as NonNullable<
        S['webviewRequests']
      >[K]['result'] extends null | undefined | void
        ? never
        : K
    ]-?: StandardSchemaV1<unknown, NonNullable<S['webviewRequests']>[K]['result']>;
  };
  /** One for what the page saved with `setState`, when the messages have a `state`. */
  readonly state: unknown extends S['state']
    ? Record<never, never>
    : StandardSchemaV1<unknown, Exclude<S['state'], undefined>>;
}

/**
 * The messages of a webview together with the checks on what its page sends.
 * Made with {@link defineWebviewProtocol}.
 */
export interface WebviewProtocol<S extends WebviewRpcSchema = WebviewRpcSchema> {
  /** For the `params` of the requests the extension answers. */
  readonly hostRequests: Readonly<Record<string, StandardSchemaV1>>;
  /** For the events the page sends. */
  readonly webviewEvents: Readonly<Record<string, StandardSchemaV1>>;
  /** For the `result` of the requests the page answers. */
  readonly webviewRequests: Readonly<Record<string, StandardSchemaV1>>;
  /** For what the page saved with `setState`. */
  readonly state?: StandardSchemaV1;
  /** Phantom carrier for the type of the messages. Never present at runtime. */
  readonly messages?: () => S;
}

/**
 * What a restorer and the `resolve` of a view are handed of the state that the page
 * saved: `undefined` when there is none, or none that passed its check. It is
 * `unknown` where the messages `S` have no `state`.
 */
export type WebviewSavedState<S extends WebviewRpcSchema> = unknown extends S['state']
  ? unknown
  : S['state'] | undefined;

/**
 * Declares the messages of a webview together with a check on everything that
 * comes from its page. `openPanel`, `restorePanel` and `defineWebviewView` take
 * it as their `protocol`, and the types of the messages from it.
 *
 * The types alone hold both sides to each other while they are compiled. At
 * runtime any script in the page can post a message, and what a page saved can be
 * from an earlier version of the extension.
 *
 * The type of `checks` asks for a schema wherever the page sends something: the
 * `params` of a request that the extension answers, an event, the `result` of a
 * request that the page answers, and the `state` that it saved. `s` has schemas, and
 * any synchronous Standard Schema will do. A handler is given what its schema
 * returns.
 *
 * What fails its check goes no further. A request of the page is answered with the
 * error and an event is dropped, each with a warning in the log. A saved state is
 * `undefined` then, with a warning too. A `request` of the extension rejects.
 *
 * @example
 * ```ts
 * interface ReportMessages extends WebviewRpcSchema {
 *   hostRequests: { rename: { params: { name: string }; result: boolean } };
 *   webviewEvents: { ready: null; selected: string };
 *   hostEvents: { progress: number };
 *   state: { filter: string };
 * }
 *
 * const ReportProtocol = defineWebviewProtocol<ReportMessages>({
 *   hostRequests: { rename: s.object({ name: s.string({ minLength: 1 }) }) },
 *   webviewEvents: { selected: s.string() },
 *   state: s.object({ filter: s.string() }),
 * });
 *
 * const panel = webviews.openPanel({
 *   viewType: 'sample.report',
 *   title: 'Report',
 *   protocol: ReportProtocol,
 * });
 * panel.rpc.onRequest('rename', ({ name }) => reports.rename(name));
 * ```
 *
 * @group Declarations
 */
export function defineWebviewProtocol<S extends WebviewRpcSchema>(
  checks: Partial<WebviewProtocolChecks<S>> & {
    // Only what would be empty can be left out.
    readonly [
      K in keyof WebviewProtocolChecks<S> as Record<
        never,
        never
      > extends WebviewProtocolChecks<S>[K]
        ? never
        : K
    ]: WebviewProtocolChecks<S>[K];
  }
): WebviewProtocol<S> {
  // Which fields there are depends on `S`, which is open here.
  const {
    hostRequests = {},
    webviewEvents = {},
    webviewRequests = {},
    state,
  } = checks as unknown as Partial<WebviewProtocol>;
  return Object.freeze({
    hostRequests: frozenCopy(hostRequests),
    webviewEvents: frozenCopy(webviewEvents),
    webviewRequests: frozenCopy(webviewRequests),
    ...(state === undefined ? {} : { state }),
  });
}

/** A name without a schema carries nothing, and nothing is what it is held to. */
const nothing: Validator<unknown> = {
  validate: (value) =>
    value === undefined || value === null
      ? { ok: true, value }
      : {
          ok: false,
          issues: [{ message: 'must be undefined or null, as the protocol has no check for it' }],
        },
};

/**
 * Makes a function that returns what the schema makes of a value, and throws what
 * is wrong with it.
 *
 * @param part - What the error calls the value: the `params` of a request, say
 * @param message - The name of the message that the value is a part of
 */
function checkOf(
  schema: StandardSchemaV1 | undefined,
  part: string,
  message?: string
): (value: unknown) => unknown {
  const validator = schema === undefined ? nothing : toValidator(schema);
  return (value) => {
    const outcome = validator.validate(value);
    if (outcome.ok) {
      return outcome.value;
    }
    const what = message === undefined ? part : `${part} of "${message}"`;
    throw validationError({
      code: 'WEBVIEW_MESSAGE_INVALID',
      message: `Invalid ${what}${describeIssues(outcome.issues, part)}.`,
      details: { issues: outcome.issues },
    });
  };
}

const schemaOf = (
  schemas: Readonly<Record<string, StandardSchemaV1>>,
  name: PropertyKey
): StandardSchemaV1 | undefined =>
  Object.hasOwn(schemas, name) ? schemas[String(name)] : undefined;

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** What a page is held to, and who hears of it when the page is not. */
export interface PageChecks {
  /** The `viewType` of the panel or the id of the view, for the log. */
  readonly name: string;
  readonly protocol?: WebviewProtocol | undefined;
  readonly logger: Logger;
}

/**
 * Puts the checks of a protocol between a channel and those who use it. Without
 * a protocol the channel is returned as it is.
 */
export function checkedRpc<S extends WebviewRpcSchema>(
  rpc: WebviewRpc<S>,
  { name, protocol, logger }: PageChecks
): WebviewRpc<S> {
  if (protocol === undefined) {
    return rpc;
  }
  const refused = (error: unknown): void => {
    logger.warn('webview message is invalid; not passed on', {
      webview: name,
      reason: reasonOf(error),
    });
  };

  return {
    ...rpc,

    async request(method, params, options) {
      const check = checkOf(schemaOf(protocol.webviewRequests, method), 'result', String(method));
      // Whoever asked is told what is wrong with the answer, so the log is not.
      return check(await rpc.request(method, params, options));
    },

    onRequest(method, handler) {
      const check = checkOf(schemaOf(protocol.hostRequests, method), 'params', String(method));
      return rpc.onRequest(method, (params, context) => {
        let checked: unknown;
        try {
          checked = check(params);
        } catch (error) {
          refused(error);
          throw error;
        }
        return handler(checked, context);
      });
    },

    onEvent(event, handler) {
      const check = checkOf(schemaOf(protocol.webviewEvents, event), 'payload', String(event));
      return rpc.onEvent(event, (payload) => {
        let checked: unknown;
        try {
          checked = check(payload);
        } catch (error) {
          refused(error);
          return;
        }
        handler(checked as never);
      });
    },
  };
}

/** What a page saved, or `undefined` when it saved nothing or its check refuses it. */
export function checkedState({ name, protocol, logger }: PageChecks, state: unknown): unknown {
  if (state === undefined || protocol?.state === undefined) {
    return state;
  }
  try {
    return checkOf(protocol.state, 'state')(state);
  } catch (error) {
    logger.warn('webview state is invalid; left out', { webview: name, reason: reasonOf(error) });
    return undefined;
  }
}
