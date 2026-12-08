export interface LoginPersistenceStatus {
  enabled: boolean;
  expiresAtMs: number | null;
  matchesCurrentAccount: boolean;
  lastError: string | null;
  retentionDays: number;
}

export interface LoginPersistenceActionResult {
  ok: boolean;
  message: string;
  status: LoginPersistenceStatus;
}

export interface LoginPersistenceApi {
  getStatus(): Promise<LoginPersistenceStatus>;
  enable(): Promise<LoginPersistenceActionResult>;
  disable(): Promise<LoginPersistenceActionResult>;
  recheck(): Promise<void>;
}

const registeredApis: LoginPersistenceApi[] = [];

export function registerLoginPersistenceApi(api: LoginPersistenceApi | undefined): () => void {
  if (!api) return () => undefined;
  registeredApis.push(api);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    const index = registeredApis.lastIndexOf(api);
    if (index >= 0) registeredApis.splice(index, 1);
  };
}

export function getLoginPersistenceApi(): LoginPersistenceApi | null {
  return registeredApis.length ? registeredApis[registeredApis.length - 1] : null;
}

/** 登录后触发一次限时持久化复查；无脚本桥或失败时不阻断页面跳转或刷新。 */
export async function recheckLoginPersistence(timeoutMs = 800): Promise<void> {
  const api = getLoginPersistenceApi();
  if (!api) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      api.recheck(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      })
    ]);
  } catch {
    /* 持久化复查失败不阻断登录主流程 */
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function formatPersistenceDeadline(expiresAtMs: number | null): string {
  if (expiresAtMs === null) return "";
  return new Date(expiresAtMs).toLocaleString("zh-CN");
}
