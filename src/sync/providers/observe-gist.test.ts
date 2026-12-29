/**
 * gist 观测测试（Wave 7）。
 *
 * gist 只有文件级 API，没有对象级清单/版本/条件写，所以观测恒为
 * `corrupt` + `unsupported` —— 这不是「暂时没实现」，而是**如实拒绝**。
 * 六条断言逐个钉住「拒绝」的每一面，其中最重要的一条是：**一个请求都不发**，
 * 从而不可能有「顺手把文件列表当对象清单」的错觉。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createGistObserver, gistObserverCapabilities } from './observe-gist.ts';
import type { ProviderHttpFn, ProviderHttpRequest, ProviderHttpResponse } from './http.ts';

function counting(): { request: ProviderHttpFn; seen: ProviderHttpRequest[] } {
  const seen: ProviderHttpRequest[] = [];
  const request: ProviderHttpFn = async (req) => {
    seen.push(req);
    const response: ProviderHttpResponse = {
      status: 200,
      headers: {},
      body: new Uint8Array(),
      url: req.url,
    };
    return response;
  };
  return { request, seen };
}

function observer(request: ProviderHttpFn) {
  return createGistObserver({
    gistId: 'ab12cd',
    credentials: { getToken: async () => 'ghp_example' },
    request,
  });
}

test('gist 观测恒为 corrupt（不冒充 ok）', async () => {
  const observation = await observer(counting().request).observe();
  assert.equal(observation.status, 'corrupt');
});

test('原因码是 unsupported（不是 not-found，也不是 unparsable）', async () => {
  const observation = await observer(counting().request).observe();
  assert.equal(observation.reason, 'unsupported');
});

test('不编造清单：manifest 恒为 undefined', async () => {
  const observation = await observer(counting().request).observe();
  assert.equal(observation.manifest, undefined);
});

test('不编造对象清单：objects 恒为 undefined（文件列表不是 R-03 意义上的清单）', async () => {
  const observation = await observer(counting().request).observe();
  assert.equal(observation.objects, undefined);
});

test('能力位如实：没有 list、没有 conditional-write', () => {
  const capabilities = observer(counting().request).capabilities();
  assert.deepEqual(capabilities, gistObserverCapabilities(false));
  assert.ok(!capabilities.includes('list'), 'gist has no object-level listing');
  assert.ok(!capabilities.includes('conditional-write'), 'gist PATCH has no CAS');
  assert.ok(capabilities.includes('read'));
});

test('零请求：拒绝发生在任何网络调用之前', async () => {
  const { request, seen } = counting();
  await observer(request).observe();
  assert.equal(seen.length, 0, 'an unsupported observation must not touch the remote at all');
});
