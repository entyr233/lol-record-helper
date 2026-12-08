import { mountLolTft } from "./mount";

export { mountLolTft };
export { mountHelperLogin } from "./helperLogin";
export type { HelperLoginMountOptions } from "./helperLogin";
export type { MountOptions, MountedInstance } from "./mount";
export type { LoginPersistenceActionResult, LoginPersistenceApi, LoginPersistenceStatus } from "./utils/loginPersistence";
export const version = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "dev";
