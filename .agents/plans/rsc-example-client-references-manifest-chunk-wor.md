## Plan

**Goal:** 把 RSC example 的运行时装配下沉到框架包：用官方式动态 client references 取代 manifest/chunk workaround，改为单 RSC 端点 + payload action，并迁到整文档 SSR（server-side Document 包装 + #root 容器，含全局 CSS）；同时保留 MyReact 特有的 use/Suspense 流等待机制、No-SSR RSC 的 createRoot(#root) 路径，并避开 bootstrapScriptContent 位置、createFromFetch 非 2xx、formState/useActionState 未实现等运行时差异；删除 index.html、html-shell、自写 html-stream 与独立 action endpoint。

**Key files:**
- `packages/myreact-server/src/server/flight-server.ts`
- `packages/myreact-server/src/client/flight-client.ts`
- `packages/myreact-vite/src/rsc/plugins/virtual-modules-plugin.ts`
- `packages/myreact-vite/src/rsc/plugins/build-plugin.ts`
- `ui/rsc-example/src/framework/entry.ssr.tsx`

**Steps:**
1. 先固化 MyReact 的流等待语义：在 runtime helper 内保留 SsrRoot + use(payloadPromise) + 外层 Suspense，不照搬 React 的 await createFromReadableStream；补注释说明 use 在 pending 时 throw promise、processPromise 注册 asyncLoadList、mountAsync 循环 drain、renderToReadableStream 在 onAllReady 才 close；并加一个延迟 Flight chunk 探针验证 shell/root/allReady 顺序。
2. 在 @my-react/react-server 增加通用 runtime 导出：server 侧 renderToReadableStream/decodeReply/decodeAction/loadServerAction，client 侧 createFromReadableStream/createFromFetch/encodeReply/setServerCallback，统一从 server/index.ts 与 client/index.ts 导出；decodeFormState/createTemporaryReferenceSet 先只导出、不纳入 Phase 2 交付。
3. 把 createFlightServer.renderToStream 与 createFlightClient 的 SsrRoot/use(payloadPromise)/Suspense 保留为 runtime 内部实现，增加 selectRoot（默认 payload.root）和 payload 包装支持；example 不再直接写 use/SsrRoot。
4. 在 @my-react/react-server/client 增加 createClientReferencesModuleLoader(map)：按 metadata.id 调用 map[id]()，返回模块命名空间，preloadModule 复用同一 import；不依赖 manifest。
5. 新增 @my-react/react-vite/rsc/client、/rsc/ssr、/rsc/server 三个 Vite 适配入口，更新 package.json exports 与 buildOptions；client/ssr 适配器导入 virtual:my-react-rsc/client-references 并绑定 runtime，server 适配器提供 getClientEntryUrl/getCss。
6. 把 virtual:my-react-rsc/client-references 改成动态 map：export default { [moduleId]: () => import(moduleId) }，按 module 去重；当 environment.name === 'ssr' 且 command === 'serve' 时给 specifier 追加 ?__my_react_rsc_ssr_original，避免 dev SSR 拿到 rsc proxy。删除静态 import * as、referenceKey key 和 group 变体。
7. 修改 createClientManifestResolver：返回 { id: metadata.id, name, chunks: [] }，id 保持 source moduleId；createFlightServer 默认使用该 resolver，去掉 manifest 必填。
8. 更新 entry.browser 与 entry.ssr：从 @my-react/react-vite/rsc/client、/rsc/ssr 导入 map 与 runtime；删除 clientManifest、window.__MY_REACT_RSC_CLIENT_MANIFEST__、loadProdSsrManifest、createManifestModuleLoader 和 dev SSR 全局 loader。
9. 删除 manifest/strict workaround：injectClientReferenceEntries、client preserveEntrySignatures、chunk tracker/groupChunkId、findClientEntryChunk（改为只找 app entry）、generateClientManifest/client-manifest.json/内联 manifest、SSR 额外 client inputs 与 ssr-client-manifest.json。
10. 新增 virtual:my-react-rsc/client-entry 与 virtual:my-react-rsc/css：client-entry 在 dev 返回 client entry 源 URL、build 返回 app entry chunk URL；css 从 client/rsc bundle 的 viteMetadata.importedCss 收集并拼 base，dev 回退到全局样式路径；补虚拟模块类型并更新 vite-env.d.ts。
11. Phase 1 验证：prod build 后 client ref 仍独立 chunk 且导出 default；Flight id 保持 /src/...#name；/ 与 /__rsc 正常；dist 下不再生成 client-manifest.json/ssr-client-manifest.json；dev SSR 能渲染真实 client 组件。
12. Phase 2：把 resolveSameOriginPageUrl/jsonResponse 移到 @my-react/react-server/server；entry.rsc 改为单 handler：识别 action header 后 decodeReply/loadServerAction 或 decodeAction，调用 assertSameOriginActionRequest，构造 RscPayload { root, returnValue? }；不把 formState 纳入交付（MyReact useActionState 是 placeholder，hydrateRoot Options 无 formState），保留普通 form action 的 decodeAction。错误 digest/message 必须在 renderToReadableStream 之前放进 returnValue。
13. Phase 2：createFlightClient 的 callServer 改为 POST rscEndpoint + React-Server-Action，解码返回的 Flight payload 并取 returnValue.data；!ok 时抛带 digest 的 Error；createFromFetch 不再对 !response.ok 直接 throw（当前 flight-client.ts:136-145 会 throw）：text/x-component 解码 payload，application/json 解析 error；页面请求的 500 才走普通错误。删除 actionEndpoint、X-My-React-RSC-Error-* 头解析和 createServerActionError。
14. Phase 2：entry.browser 用 setServerCallback 更新 payload state 并在 !ok 时 throw；entry.rsc/entry.ssr/Root 统一消费 payload.root；删除独立 action 路由和 handleServerAction 调用（保留导出给非 RSC/Node 场景）；hydrateRoot 不传 formState。
15. Phase 2：从 vite.config、virtual:my-react-rsc/config、bootstrap-script、dev-server-plugin 删除 actionEndpoint；action 请求保留 same-origin 校验；验证成功/失败/FormData/普通 form action/CSRF 和单次往返。
16. Phase 3：保留 Root 为 app-only（<div class="app">），新增 server-side Document 组件（<html><head>CSS/字体</head><body><div id="root">{children}</div><script>self.__NO_HYDRATE=1</script><script type="module" src={getClientEntryUrl()}></script></body></html>）；entry.ssr 用 Document 包 SsrRoot，客户端仍挂 #root。不要 Root 返回整文档，也不要 createRoot(document)/hydrateRoot(document)（MyReact RenderContainer=Element，render.ts:11）。
17. Phase 3：entry.ssr 改为整文档渲染（Document 包 SsrRoot），但继续调用 runtime 的 renderToStream（内部 SsrRoot/use/Suspense 不变）：rscStream.tee()；不要用 bootstrapScriptContent/bootstrapModules/bootstrapScripts（MyReact 在 mountLoop 之后才 push generatedScript，server-stream-dispatch.ts:292-303，整文档时会落到 </html> 之后）；client entry 和 __NO_HYDRATE 作为 Document 内 script 在 </body> 前；HTML 流经 rsc-html-stream/server；SSR 失败回退空 Document + __NO_HYDRATE + 500，并保留 Flight 注入。
18. Phase 3：entry.rsc 删除 getHtmlShell、concatHtmlStream、injectRSCPayloadAtEnd、prefix/suffix 拼接；SSR 模式返回 entry.ssr.renderHTML 的 Document HTML stream；No-SSR 模式返回空 Document（含 #root + client entry script）+ Flight payload（供 createRoot(#root)）。
19. Phase 3：entry.browser 容器固定 #root：SSR 模式 hydrateRoot(#root, payload.root)，No-SSR/__NO_HYDRATE 模式 createRoot(#root, payload.root)；hydrateRoot 的 Options 只有 onRecoverableError/identifierPrefix（create-root.ts:11-14），不传 formState；沿用 runtime 的 use(payloadPromise) + 外层 Suspense，不要先 await createFromReadableStream；改用 rsc-html-stream/client 读取 payload，BrowserRoot 持有 payload state，GlobalErrorBoundary，保留 rsc:update HMR。
20. Phase 3：删除 ui/rsc-example/src/framework/html-stream.ts、html-shell.ts、packages/myreact-vite/src/rsc/bootstrap-script.ts 与 bootstrap plugin、build-plugin 的 emitIndexHtml、dev-server-plugin 的 indexHtml/template/__MY_REACT_RSC_GET_HTML_TEMPLATE__；server.mjs 只服务静态 assets，所有 HTML 交给 handler；删除 index.html。
21. Phase 3：CSS 一起落地：virtual:my-react-rsc/css 汇总 client entry、client ref chunks 与 rsc 侧 CSS，Document 在 head 渲染 <link>；删除 module-loader 的 injectStyleLinks；客户端导航 CSS 走 Vite 动态 import preload。范围限定为全局 CSS + client ref CSS，不做 per-component loadCss。
22. 更新 RSC.md、RSC-AUDIT.md、openspec/changes/implement-rsc/{tasks,design}.md 与 example 类型声明，删除 action endpoint、client manifest、index.html、自写 html-stream 的描述和残留引用，并记录 MyReact 运行时差异：use/Suspense 流等待、#root 容器、bootstrap script 必须在 Document 内、createFromFetch 非 2xx 解码、formState/useActionState 未实现。
23. 全量验证：prod build + node server.mjs；curl /、/__rsc?url=/、action POST；确认 HTML 含 __FLIGHT_DATA/CSS link/client entry script 且 script 在 </body> 前、没有 </html> 后的脚本；action 失败 500 能被 createFromFetch 解码出 returnValue.ok=false；RSC_SSR=0 build + server.mjs 返回空 Document + payload 并由 createRoot(#root) 渲染；模拟 SSR throw 走 __NO_HYDRATE + createRoot；dev curl / 与 /__rsc；tsc/lint/prettier；延迟 Flight chunk 探针验证 shell/root/allReady；手工验证 hydration、client ref、action error boundary。

**Risks / trade-offs:**
MyReact 的 use 在 pending 时 throw promise，依赖 defaultReadPromise -> processPromise(asyncLoadList) -> mountAsync 循环 drain -> onAllReady 才 close；SsrRoot + 外层 Suspense 是内部保证，不能按 React 官方写法删掉或改成先 await createFromReadableStream。MyReact 的 createRoot/hydrateRoot 容器是 Element（RenderContainer=Element），不能照官方用 document；整文档交给 server-side Document 包装，客户端固定 #root，No-SSR 走 createRoot(#root)。bootstrapScriptContent/bootstrapModules/bootstrapScripts 在 MyReact 会被 append 到 mountLoop 之后（server-stream-dispatch.ts:292-303），整文档时会落到 </html> 之后，必须改用 Document 内 script。createFromFetch 当前对 !response.ok 直接 throw（flight-client.ts:136-145），单端点 action 的 500 payload 会被吞，必须先改成按 content-type 解码。formState/useActionState 未实现：useActionState 是 placeholder（compat.ts:8-16），hydrateRoot Options 无 formState（create-root.ts:11-14），Phase 2 不交付 formState。temporaryReferences 在 @lazarv 的 DecodeReplyOptions/encodeReply 有，但 server createTemporaryReferenceSet 返回 WeakMap<object,string> 与 Map<string,unknown> 类型不一致，先用最小验证，不作为 Phase 2 必交付。dev SSR 仍会把 use client 代理掉，动态 map 必须带 ?__my_react_rsc_ssr_original。删除 strict entry/额外 inputs 后需验证 Rollup 不会 tree-shake client ref 导出。整文档 SSR 移除了 Vite HTML 管线，base、字体、CSS link、资源 URL 都要重新确认。CSS 只做全局 + client ref 级别，per-component loadCss 不在本计划；action 改单端点后不再兼容 /__rsc_action 与 digest headers（用户已确认）。环境无 Playwright/Puppeteer，hydration 与点击链路只能手工验证。

**Verification:**
- `pnpm --dir ui/rsc-example build` 成功；`dist/client` 不再有 `index.html`/`client-manifest.json`，`dist/ssr` 不再有 `ssr-client-manifest.json`；client ref 仍有独立 chunk 且 `export { X as default }`。\n- 延迟 Flight chunk 探针：SSR 先输出 shell/fallback，再输出 root；`renderToReadableStream(...).allReady` 在 payload promise 完成后 resolve；不依赖 React 原生 use 语义。\n- `curl /` 的 HTML：client entry script 与 __NO_HYDRATE 在 `</body>` 前；`</html>` 之后没有脚本；含 `__FLIGHT_DATA`、CSS `<link>`、`#root`。\n- `node ui/rsc-example/server.mjs` 后：`curl '/__rsc?url=/'` 返回 `text/x-component` 且 Flight client reference id 为 `/src/...#name`；action POST 成功返回 payload；失败返回 500 + `returnValue.ok=false`，客户端 `createFromFetch` 能解码（不是 generic Flight request failed）；跨源 action 被 same-origin 校验拒绝，JSON 403 走错误分支。\n- `curl -X POST /__rsc_action` 返回 404。\n- `RSC_SSR=0 pnpm --dir ui/rsc-example build` + `node server.mjs`：`/` 返回空 Document + Flight payload，客户端 `createRoot(#root)` 渲染；没有 `hydrateRoot`；action 仍可用。\n- 模拟 SSR throw：返回空 Document + `__NO_HYDRATE=1` + Flight payload，客户端 `createRoot(#root)`，错误进 boundary。\n- `grep` 确认 example/framework 中没有 `createRoot(document)`/`hydrateRoot(document)`；没有 `hydrateRoot(..., { formState })`；没有对 `useActionState` 的依赖。\n- `pnpm --dir ui/rsc-example dev` 后 `curl /` 返回 HTML 且 `curl '/__rsc?url=/'` 正常；dev SSR 能渲染 client 组件（不是 proxy）。\n- `pnpm lint`、`pnpm prettier --check`、`tsc` 通过（仅保留仓库预存的 @my-react/react 7 条错误）。\n- 手工浏览器验证：SSR hydration 无 mismatch、No-SSR createRoot 首屏正常、client ref 交互正常、action 错误进入 error boundary、HMR 正常。"]

```mermaid
flowchart TD
  DOC[server Document: html/head/body/#root + client entry script before /body] --> RSC[entry.rsc]
  RSC -->|RSC request| F[Flight stream]
  RSC -->|HTML request| SSR[entry.ssr: Document + runtime renderToStream]
  SSR --> USE[use(payloadPromise) + outer Suspense]
  USE --> WAIT[processPromise -> asyncLoadList -> mountAsync drain]
  WAIT --> HTML[HTML shell then #root + __FLIGHT_DATA + CSS links]
  HTML --> B[entry.browser at #root]
  RSC -->|No-SSR| EMPTY[empty Document + Flight payload]
  EMPTY --> B
  B -->|SSR: hydrateRoot #root| R[Root app-only]
  B -->|No-SSR: createRoot #root| R
  B -->|action: POST rscEndpoint + x-rsc-action| RSC
  B -->|createFromFetch decodes 200/500 Flight| RSC
  B -->|virtual client-references dynamic import| C[client chunks]
  WAIT -->|virtual client-references dynamic import| C
```
