/**
 * DSH 0.3 端口就绪装配（src/routes/web-port-ready.ts）：
 * 0.3 起 `WebServer.port` 在 listen 前为 `undefined`，端口赋值与带端口心跳必须延后到
 * `appReady.onReady()`；路由与请求信任由调用方无条件装配，不能因端口未就绪被一起跳过。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { installWebPortWhenReady, type AppReadyLike, type WebPortEffectContext } from '../../src/routes/web-port-ready.ts';

function fakeCtx(services: Record<string, unknown> = {}) {
  const effects: Array<{ label: string; dispose: () => void; active: boolean }> = [];
  const ctx: WebPortEffectContext = {
    effect(callback, label) {
      const disposer = callback();
      const entry = { label, dispose: disposer, active: true };
      effects.push(entry);
      return () => {
        entry.active = false;
        disposer();
      };
    },
    get(name) {
      return services[name];
    },
  };
  return { ctx, effects };
}

function fakeAppReady() {
  const listeners = new Set<() => void>();
  let ready = false;
  const service: AppReadyLike = {
    onReady(listener) {
      if (ready) {
        listener();
        return () => {};
      }
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  return {
    service,
    commit() {
      ready = true;
      for (const listener of listeners) listener();
      listeners.clear();
    },
    listenerCount: () => listeners.size,
  };
}

test('端口已就绪：立即写入两个盒子并触发一次心跳重报，不挂 appReady', () => {
  const { ctx, effects } = fakeCtx({ appReady: fakeAppReady().service });
  const webPort = { value: null as number | null };
  const host: { webPort?: number } = {};
  let announced = 0;
  installWebPortWhenReady({
    webServer: { port: 4321 },
    webPort,
    host,
    ctx,
    onReady: () => { announced += 1 },
  });
  assert.equal(webPort.value, 4321);
  assert.equal(host.webPort, 4321);
  assert.equal(announced, 1);
  assert.equal(effects.length, 0);
});

test('端口未就绪 + appReady：先不写入；端口就绪并 commit 后写入并重报', () => {
  const appReady = fakeAppReady();
  const { ctx, effects } = fakeCtx({ appReady: appReady.service });
  const webPort = { value: null as number | null };
  const host: { webPort?: number } = {};
  const webServer = { port: undefined as number | undefined };
  let announced = 0;
  installWebPortWhenReady({
    webServer,
    webPort,
    host,
    ctx,
    onReady: () => { announced += 1 },
  });
  assert.equal(webPort.value, null);
  assert.equal(host.webPort, undefined);
  assert.equal(announced, 0);
  assert.equal(effects.length, 1);
  assert.equal(effects[0]!.label, 'config-manager: web port ready');

  webServer.port = 4321;
  appReady.commit();
  assert.equal(webPort.value, 4321);
  assert.equal(host.webPort, 4321);
  assert.equal(announced, 1);
  assert.equal(appReady.listenerCount(), 0);

  effects[0]!.dispose();
});

test('插件在端口就绪前卸载：appReady 监听被撤销，commit 后不写端口也不重报', () => {
  const appReady = fakeAppReady();
  const { ctx, effects } = fakeCtx({ appReady: appReady.service });
  const webPort = { value: null as number | null };
  const host: { webPort?: number } = {};
  const webServer = { port: undefined as number | undefined };
  let announced = 0;
  installWebPortWhenReady({
    webServer,
    webPort,
    host,
    ctx,
    onReady: () => { announced += 1 },
  });
  effects[0]!.dispose();
  assert.equal(appReady.listenerCount(), 0);
  webServer.port = 5000;
  appReady.commit();
  assert.equal(webPort.value, null);
  assert.equal(host.webPort, undefined);
  assert.equal(announced, 0);
});

test('端口未就绪且无 appReady：只记警告，不崩溃、不写端口', () => {
  const { ctx, effects } = fakeCtx({});
  const webPort = { value: null as number | null };
  const host: { webPort?: number } = {};
  const warnings: string[] = [];
  let announced = 0;
  installWebPortWhenReady({
    webServer: { port: undefined },
    webPort,
    host,
    ctx,
    onReady: () => { announced += 1 },
    log: { warn: (message) => warnings.push(message) },
  });
  assert.equal(webPort.value, null);
  assert.equal(host.webPort, undefined);
  assert.equal(announced, 0);
  assert.equal(effects.length, 0);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /appReady 不可用/);
});

test('appReady commit 时端口仍为 undefined：不写端口、不触发心跳', () => {
  const appReady = fakeAppReady();
  const { ctx } = fakeCtx({ appReady: appReady.service });
  const webPort = { value: null as number | null };
  const host: { webPort?: number } = {};
  let announced = 0;
  installWebPortWhenReady({
    webServer: { port: undefined },
    webPort,
    host,
    ctx,
    onReady: () => { announced += 1 },
  });
  appReady.commit();
  assert.equal(webPort.value, null);
  assert.equal(host.webPort, undefined);
  assert.equal(announced, 0);
});
