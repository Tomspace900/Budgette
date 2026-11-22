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
import type * as aiLogs from "../aiLogs.js";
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
import type * as llm_config from "../llm/config.js";
import type * as llm_gemini from "../llm/gemini.js";
import type * as llm_index from "../llm/index.js";
import type * as llm_openaiCompat from "../llm/openaiCompat.js";
import type * as llm_types from "../llm/types.js";
import type * as mcp from "../mcp.js";
import type * as mcpTokens from "../mcpTokens.js";
import type * as naming from "../naming.js";
import type * as passkeys from "../passkeys.js";
import type * as settings from "../settings.js";
import type * as summaries from "../summaries.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  ai: typeof ai;
  aiLogs: typeof aiLogs;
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
  "llm/config": typeof llm_config;
  "llm/gemini": typeof llm_gemini;
  "llm/index": typeof llm_index;
  "llm/openaiCompat": typeof llm_openaiCompat;
  "llm/types": typeof llm_types;
  mcp: typeof mcp;
  mcpTokens: typeof mcpTokens;
  naming: typeof naming;
  passkeys: typeof passkeys;
  settings: typeof settings;
  summaries: typeof summaries;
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
