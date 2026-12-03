/**
 * 极简 XML 提取的结构判据（D-3 / R-03）。
 *
 * 钉死一件事：**解析不出结构时必须失败，不得当成空**。有根但缺闭合标签的响应
 * （`<ListBucketResult><Name>b</Name>`）以前会被判「格式正确、零条目」，
 * 于是「索引读不懂」被冒充成「远端什么都没有」—— 那正是 R-03 要禁的。
 *
 * 同时钉住不能误伤的三件事：自闭合空元素合法、注释/CDATA 里的 `</` 不算闭合、
 * 属性值里的 `>` 不截断标签。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { isWellFormedXml, parseDavResponses, parseS3ListPage } from './xml.ts';

const S3_HEAD = '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">';
const S3_TAIL = '</ListBucketResult>';

/** 一个合法的空桶响应（必须有 KeyCount 语义，条目集为空但结构完整）。 */
function emptyBucket(): string {
  return `${S3_HEAD}<Name>b</Name><KeyCount>0</KeyCount><IsTruncated>false</IsTruncated>${S3_TAIL}`;
}

test('未闭合的根元素 → 解析失败，不得返回空条目集', () => {
  const unterminatedRoot = `${S3_HEAD}<Name>b</Name><KeyCount>0</KeyCount>`;
  assert.equal(isWellFormedXml(unterminatedRoot), false);
  assert.equal(parseS3ListPage(unterminatedRoot), undefined);

  // 对照：同一段内容补上闭合就是合法空桶，证明失败原因只在闭合。
  assert.equal(isWellFormedXml(emptyBucket()), true);
  assert.deepEqual(parseS3ListPage(emptyBucket())?.entries, []);
});

test('未闭合的子元素 → 解析失败（根闭合但内部悬空）', () => {
  const danglingChild = `${S3_HEAD}<Name>b</Name><Contents><Key>a.txt</Key>${S3_TAIL}`;
  assert.equal(isWellFormedXml(danglingChild), false);
  assert.equal(parseS3ListPage(danglingChild), undefined);

  // 对照：把 `<Contents>` 闭合就合法，且能取到那一条。
  const closedChild = `${S3_HEAD}<Contents><Key>a.txt</Key></Contents>${S3_TAIL}`;
  assert.equal(isWellFormedXml(closedChild), true);
  assert.deepEqual(
    parseS3ListPage(closedChild)?.entries.map((entry) => entry.key),
    ['a.txt'],
  );
});

test('自闭合空元素合法（<Foo/> 不要求闭合标签）', () => {
  const withSelfClosing = `${S3_HEAD}<Name>b</Name><Empty/><Contents><Key>k</Key><Meta/></Contents>${S3_TAIL}`;
  assert.equal(isWellFormedXml(withSelfClosing), true);
  assert.deepEqual(
    parseS3ListPage(withSelfClosing)?.entries.map((entry) => entry.key),
    ['k'],
  );
});

test('正常文档合法：S3 一页与 WebDAV multistatus 都能取到条目', () => {
  const page = `${S3_HEAD}<IsTruncated>true</IsTruncated><NextContinuationToken>tok</NextContinuationToken><Contents><Key>objects/a</Key><Size>3</Size><ETag>"abc"</ETag></Contents>${S3_TAIL}`;
  assert.equal(isWellFormedXml(page), true);
  const parsed = parseS3ListPage(page);
  assert.equal(parsed?.isTruncated, true);
  assert.equal(parsed?.nextToken, 'tok');
  assert.deepEqual(parsed?.entries.map((entry) => entry.key), ['objects/a']);

  const dav = `<d:multistatus xmlns:d="DAV:"><d:response><d:href>/dsh/manifest.json</d:href><d:propstat><d:prop><d:getcontentlength>7</d:getcontentlength><d:getetag>W/"e1"</d:getetag></d:prop></d:propstat></d:response></d:multistatus>`;
  assert.equal(isWellFormedXml(dav), true);
  const davEntries = parseDavResponses(dav);
  assert.equal(davEntries?.length, 1);
  assert.equal(davEntries?.[0]?.href, '/dsh/manifest.json');
  assert.equal(davEntries?.[0]?.contentLength, 7);
  assert.equal(davEntries?.[0]?.etag, 'e1');
});

test('注释与 CDATA 里的 </ 不得误判为闭合', () => {
  // 注释里出现 `</ListBucketResult>`：若按裸文本匹配会误判「已闭合」。
  const onlyInComment = `${S3_HEAD}<Name>b</Name><!-- ${S3_TAIL} --><Contents><Key>a</Key></Contents>`;
  assert.equal(isWellFormedXml(onlyInComment), false);
  assert.equal(parseS3ListPage(onlyInComment), undefined);

  // CDATA 同理；CDATA 内出现未闭合的 `<Name>` 也不得影响结构判定。
  const onlyInCdata = `${S3_HEAD}<Name>b</Name><![CDATA[${S3_TAIL}<Name>]]><Contents><Key>a</Key></Contents>`;
  assert.equal(isWellFormedXml(onlyInCdata), false);

  // 反面：注释/CDATA 存在但整体闭合 → 合法，注释内容不参与取值。
  const bothBalanced = `${S3_HEAD}<Name>b</Name><!-- </Other> --><![CDATA[ </X> ]]><Contents><Key>a</Key></Contents>${S3_TAIL}`;
  assert.equal(isWellFormedXml(bothBalanced), true);
  assert.deepEqual(parseS3ListPage(bothBalanced)?.entries.map((entry) => entry.key), ['a']);
});

test('属性值里的 > 不截断标签，嵌套错序必须失败', () => {
  const withAngleInAttr = `${S3_HEAD}<Contents><Key>a</Key><Custom xmlns:x="a>b"/></Contents>${S3_TAIL}`;
  assert.equal(isWellFormedXml(withAngleInAttr), true);

  // 错序闭合：`<a><b></a></b>` —— 有闭合但不配对，属结构损坏。
  assert.equal(isWellFormedXml(`${S3_HEAD}<Name>b</Name><a><b></a></b>${S3_TAIL}`), false);

  // 完全没有根元素（原断言保留为补充用例）。
  assert.equal(isWellFormedXml('<Error><Code>InternalError</Code></Error>'), true);
  assert.equal(parseS3ListPage('<Error><Code>InternalError</Code></Error>'), undefined);
  assert.equal(parseDavResponses('<Error><Code>InternalError</Code></Error>'), undefined);
});
