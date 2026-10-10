/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as ai from "../ai.js";
import type * as annotations from "../annotations.js";
import type * as auth from "../auth.js";
import type * as bankApi from "../bankApi.js";
import type * as banks from "../banks.js";
import type * as chat from "../chat.js";
import type * as crons from "../crons.js";
import type * as flows from "../flows.js";
import type * as http from "../http.js";
import type * as ledger from "../ledger.js";
import type * as lib from "../lib.js";
import type * as naming from "../naming.js";
import type * as passkeys from "../passkeys.js";
import type * as settings from "../settings.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  ai: typeof ai;
  annotations: typeof annotations;
  auth: typeof auth;
  bankApi: typeof bankApi;
  banks: typeof banks;
  chat: typeof chat;
  crons: typeof crons;
  flows: typeof flows;
  http: typeof http;
  ledger: typeof ledger;
  lib: typeof lib;
  naming: typeof naming;
  passkeys: typeof passkeys;
  settings: typeof settings;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
