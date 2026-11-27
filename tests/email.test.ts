/**
 * Email core tests — run with: npx tsx tests/email.test.ts
 * Exits non-zero on any failure. No network: providers use fake fetch.
 */
import { createHmac, createSign } from 'node:crypto';
import { buildRawMime, parseMime } from '../src/lib/email/parse';
import { normalizeSubject, resolveThreadKey, spamScore } from '../src/lib/email/threading';
import { blockRemoteImages, sanitizeHtml } from '../src/lib/email/sanitize';
import { CloudflareProvider, ResendProvider, SesProvider, getProvider, listProviders, signSigV4 } from '../src/lib/email/providers';
import { parseResendEvent, parseSesNotification, snsStringToSign, verifyResendWebhook, verifySnsMessage } from '../src/lib/email/events';
import { ProviderError } from '../src/lib/email/types';

let failures = 0;
let passes = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) {
    passes++;
    console.log(`  ok - ${name}`);
  } else {
    failures++;
    console.error(`  FAIL - ${name}${extra !== undefined ? ` :: ${JSON.stringify(extra)}` : ''}`);
  }
}
function eq(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function main() {
  /* ---------------- MIME roundtrip ---------------- */
  console.log('MIME roundtrip');
  const attachmentBytes = new Uint8Array([0, 1, 2, 250, 251, 10, 13, 99, 100]);
  const attachmentB64 = Buffer.from(attachmentBytes).toString('base64');
  const raw = buildRawMime({
    from: 'zakir@example.com',
    fromName: 'Zakir Hössen',
    to: ['bob@example.org', 'carol@example.org'],
    cc: ['dan@example.org'],
    subject: 'Réunion — café ☕ at 9',
    text: 'Hello plain body',
    html: '<p>Hello <b>html</b> body</p>',
    headers: { 'In-Reply-To': '<parent@example.com>', References: '<root@example.com> <parent@example.com>' },
    attachments: [{ filename: 'data.bin', contentType: 'application/octet-stream', contentBase64: attachmentB64 }],
    messageId: 'msg-1@example.com',
    dateMs: Date.UTC(2026, 0, 15, 10, 30, 0),
  });
  check('raw uses CRLF only', !/(?<!\r)\n/.test(raw));
  check('raw has encoded-word subject', raw.includes('=?UTF-8?B?'));
  const parsed = await parseMime(raw);
  check('subject roundtrips (non-ASCII)', parsed.subject === 'Réunion — café ☕ at 9', parsed.subject);
  check('from address roundtrips', parsed.fromAddress === 'zakir@example.com', parsed.fromAddress);
  check('from name roundtrips (non-ASCII)', parsed.fromName === 'Zakir Hössen', parsed.fromName);
  check('to roundtrips', eq(parsed.to.map((t) => t.address), ['bob@example.org', 'carol@example.org']), parsed.to);
  check('cc roundtrips', eq(parsed.cc.map((t) => t.address), ['dan@example.org']), parsed.cc);
  check('messageId roundtrips', parsed.messageId === 'msg-1@example.com', parsed.messageId);
  check('inReplyTo roundtrips', parsed.inReplyTo === 'parent@example.com', parsed.inReplyTo);
  check('references roundtrip', eq(parsed.references, ['root@example.com', 'parent@example.com']), parsed.references);
  check('text roundtrips', parsed.text.trim() === 'Hello plain body', parsed.text);
  check('html roundtrips', parsed.html.includes('<b>html</b>'), parsed.html);
  check('one attachment', parsed.attachments.length === 1, parsed.attachments.length);
  check(
    'attachment bytes match',
    parsed.attachments[0] && Buffer.from(parsed.attachments[0].content).equals(Buffer.from(attachmentBytes)),
  );
  check('attachment filename/type', parsed.attachments[0]?.filename === 'data.bin' && parsed.attachments[0]?.contentType === 'application/octet-stream');
  check('date roundtrips', parsed.dateMs === Date.UTC(2026, 0, 15, 10, 30, 0), parsed.dateMs);

  const parsedFromString = await parseMime(
    'From: A <a@x.io>\r\nTo: b@y.io\r\nSubject: Hi\r\nMessage-ID: <m1@x.io>\r\n\r\nbody text',
  );
  check('string input parses', parsedFromString.messageId === 'm1@x.io' && parsedFromString.text.includes('body text'));

  /* ---------------- Threading ---------------- */
  console.log('Threading');
  check('normalizeSubject strips Re/Fwd chains', normalizeSubject('Re: Fwd: Re[2]: Hello World') === 'hello world', normalizeSubject('Re: Fwd: Re[2]: Hello World'));
  check('normalizeSubject strips list tag', normalizeSubject('[dev-list] Re: Standup notes') === 'standup notes');
  check('normalizeSubject collapses spaces', normalizeSubject('Fw:   Many   spaces') === 'many spaces');

  const threads = new Map<string, string>([
    ['root@x', 't-root'],
    ['parent@x', 't-parent'],
    ['irt@x', 't-irt'],
  ]);
  const lookup = (id: string) => threads.get(id) ?? null;
  const noSubject = () => null;

  const r1 = resolveThreadKey({ references: ['root@x', 'parent@x'], inReplyTo: 'irt@x', subjectNorm: 'x', mailboxId: 'mb1', lookup, subjectFallback: noSubject });
  check('references: last existing wins over in-reply-to', r1.threadId === 't-parent' && r1.source === 'references', r1);
  const r2 = resolveThreadKey({ references: ['missing@x'], inReplyTo: 'irt@x', subjectNorm: 'x', mailboxId: 'mb1', lookup, subjectFallback: noSubject });
  check('in-reply-to fallback', r2.threadId === 't-irt' && r2.source === 'in-reply-to', r2);
  const r3 = resolveThreadKey({ references: [], inReplyTo: null, subjectNorm: 'x', mailboxId: 'mb1', lookup, subjectFallback: () => 't-subj' });
  check('subject fallback', r3.threadId === 't-subj' && r3.source === 'subject', r3);
  const r4 = resolveThreadKey({ references: [], inReplyTo: null, subjectNorm: 'x', mailboxId: 'mb1', lookup, subjectFallback: noSubject });
  check('new thread', r4.threadId === null && r4.source === 'new', r4);

  /* ---------------- Spam score ---------------- */
  console.log('Spam score');
  const blocked = spamScore({ fromAddress: 'bad@spammy.example', text: 'hello', html: '', blocklist: ['@spammy.example'], allowlist: [] });
  check('blocklist → spam', blocked.folder === 'spam' && blocked.score >= 50 && blocked.reasons.includes('sender-blocklisted'), blocked);
  const allowed = spamScore({ fromAddress: 'bad@spammy.example', text: 'free money viagra claim your prize', html: '', blocklist: ['@spammy.example'], allowlist: ['bad@spammy.example'] });
  check('allowlist wins over blocklist+phrases', allowed.folder === 'inbox' && allowed.score === 0, allowed);
  const clean = spamScore({ fromAddress: 'a@b.io', text: 'Meeting at 3pm tomorrow, agenda attached.', html: '', blocklist: [], allowlist: [] });
  check('clean mail → inbox', clean.folder === 'inbox' && clean.score === 0, clean);
  const spammy = spamScore({ fromAddress: 'x@y.io', text: 'FREE MONEY!!! You have won the lottery winner claim your prize!!!!', html: '<p><a href="https://bit.ly/x">click</a></p>', blocklist: [], allowlist: [] });
  check('phrase/link spam → spam folder', spammy.folder === 'spam', spammy);

  /* ---------------- Sanitizer ---------------- */
  console.log('Sanitizer');
  const dirty =
    '<div onclick="evil()"><script>alert(1)</script><p style="color: red; position: fixed; background-image: url(javascript:x)">Hi</p>' +
    '<a href="javascript:alert(1)">bad</a> <a href="https://example.com/page">good</a>' +
    '<img src="https://cdn.example.com/a.png" onerror="evil()">' +
    '<img src="data:image/png;base64,iVBORw0KGgo=" alt="ok">' +
    '<img src="data:text/html;base64,PHNjcmlwdD4=" alt="bad">' +
    '<iframe src="https://evil.example.com"></iframe><form action="https://x"><input type="text"></form></div>';
  const cleanHtml = sanitizeHtml(dirty);
  check('script stripped with content', !cleanHtml.includes('alert(1)') && !cleanHtml.includes('<script'), cleanHtml);
  check('onclick stripped', !cleanHtml.includes('onclick'), cleanHtml);
  check('onerror stripped', !cleanHtml.includes('onerror'), cleanHtml);
  check('javascript: href stripped', !cleanHtml.includes('javascript:'), cleanHtml);
  check('iframe/form/input stripped', !/<(iframe|form|input)/.test(cleanHtml), cleanHtml);
  check('safe style color kept', cleanHtml.includes('color: red'), cleanHtml);
  check('unsafe style props dropped', !cleanHtml.includes('position') && !cleanHtml.includes('background-image'), cleanHtml);
  check('https link kept + hardened', cleanHtml.includes('href="https://example.com/page"') && cleanHtml.includes('rel="noopener noreferrer"') && cleanHtml.includes('target="_blank"'), cleanHtml);
  check('data:image/png img kept', cleanHtml.includes('data:image/png;base64'), cleanHtml);
  check('data:text/html img src dropped', !cleanHtml.includes('data:text/html'), cleanHtml);
  check('text content preserved', cleanHtml.includes('Hi') && cleanHtml.includes('good'), cleanHtml);

  const blockedImgs = blockRemoteImages('<p>x</p><img src="https://a.example.com/1.png"><img src=\'http://b.example.com/2.jpg\' alt="y"><img src="data:image/png;base64,AAAA">');
  check('remote images blocked count = 2', blockedImgs.blockedCount === 2, blockedImgs);
  check('blocked img keeps url in data attr', blockedImgs.html.includes('data-blocked-src="https://a.example.com/1.png"') && !/\ssrc="https?:/.test(blockedImgs.html), blockedImgs.html);
  check('data: image untouched by blocker', blockedImgs.html.includes('src="data:image/png;base64,AAAA"'), blockedImgs.html);

  /* ---------------- Providers ---------------- */
  console.log('Providers');
  check('registry lists 3 providers', listProviders().length === 3 && !!getProvider('resend') && !!getProvider('ses') && !!getProvider('cloudflare'));
  check('resend limits are free-tier numbers', ResendProvider.limits().daily === 100 && ResendProvider.limits().monthly === 3000);
  const resendDns = ResendProvider.requiredDns('example.com', { apiKey: 'k', dkimValue: 'p=abc' });
  check('resend DNS has DKIM + SPF include', resendDns.some((r) => r.name === 'resend._domainkey' && r.value === 'p=abc') && resendDns.some((r) => r.value.includes('include:_spf.resend.com')), resendDns);
  const sesDns = SesProvider.requiredDns('example.com', { accessKeyId: 'a', secretAccessKey: 's', region: 'us-east-1', dkimTokens: ['t1', 't2', 't3'] });
  check('ses DNS has 3 DKIM CNAMEs', sesDns.filter((r) => r.type === 'CNAME' && r.value.endsWith('.dkim.amazonses.com')).length === 3, sesDns);

  let resendRequest: { url: string; init: RequestInit } | null = null;
  const fakeResendFetch = (async (url: string, init: RequestInit) => {
    resendRequest = { url, init };
    return new Response(JSON.stringify({ id: 'resend-id-1' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;
  const resendResult = await ResendProvider.send(
    { apiKey: 'rk_test' },
    { from: 'a@example.com', to: ['b@example.org'], subject: 'Hi', text: 'body' },
    { fetchFn: fakeResendFetch },
  );
  check('resend send returns provider id', resendResult.providerMessageId === 'resend-id-1', resendResult);
  const rr = resendRequest as { url: string; init: RequestInit } | null;
  check('resend send hit the right endpoint with auth', rr?.url === 'https://api.resend.com/emails' && (rr.init.headers as Record<string, string>).Authorization === 'Bearer rk_test');

  const fakeSesFetch = (async (_url: string, _init: RequestInit) =>
    new Response(JSON.stringify({ MessageId: 'ses-id-1' }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as unknown as typeof fetch;
  const sesResult = await SesProvider.send(
    { accessKeyId: 'AKID', secretAccessKey: 'secret', region: 'us-east-1' },
    { from: 'a@example.com', to: ['b@example.org'], subject: 'Hi', html: '<p>x</p>' },
    { fetchFn: fakeSesFetch, nowMs: Date.UTC(2026, 0, 1) },
  );
  check('ses simple send returns MessageId', sesResult.providerMessageId === 'ses-id-1', sesResult);
  const sesRawResult = await SesProvider.send(
    { accessKeyId: 'AKID', secretAccessKey: 'secret', region: 'us-east-1' },
    { from: 'a@example.com', to: ['b@example.org'], subject: 'Hi', text: 'x', attachments: [{ filename: 'f.txt', contentType: 'text/plain', contentBase64: attachmentB64 }] },
    { fetchFn: fakeSesFetch, nowMs: Date.UTC(2026, 0, 1), messageId: 'raw-1@example.com' },
  );
  check('ses raw (attachment) send works', sesRawResult.providerMessageId === 'ses-id-1', sesRawResult);

  const cfResult = await CloudflareProvider.send(
    {},
    { from: 'a@example.com', to: ['b@example.org'], subject: 'Hi', text: 'x' },
    { sendEmailBinding: { send: async () => ({ messageId: 'cf-id-1' }) } },
  );
  check('cloudflare binding send works', cfResult.providerMessageId === 'cf-id-1', cfResult);
  let cfError: unknown = null;
  try {
    await CloudflareProvider.send({}, { from: 'a@example.com', to: ['b@example.org'], subject: 'Hi' }, {});
  } catch (err) {
    cfError = err;
  }
  check('cloudflare without binding throws ProviderError', cfError instanceof ProviderError, String(cfError));

  /* ---------------- SigV4 smoke ---------------- */
  console.log('SigV4');
  const sigInput = {
    method: 'GET',
    url: 'https://email.us-east-1.amazonaws.com/v2/email/account',
    region: 'us-east-1',
    service: 'ses',
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
    nowMs: Date.UTC(2026, 0, 15, 12, 0, 0),
  };
  const sig1 = await signSigV4(sigInput);
  const sig2 = await signSigV4(sigInput);
  check('sigv4 deterministic with fixed clock', sig1.signature === sig2.signature && sig1.signature.length === 64);
  check('sigv4 canonical request shape', sig1.canonicalRequest.startsWith('GET\n/v2/email/account\n\n') && sig1.canonicalRequest.includes('host:email.us-east-1.amazonaws.com'), sig1.canonicalRequest);
  check('sigv4 authorization header', sig1.headers.Authorization.startsWith('AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20260115/us-east-1/ses/aws4_request'), sig1.headers.Authorization);

  /* ---------------- Events: Svix ---------------- */
  console.log('Events');
  const svixSecretBytes = Buffer.from('0123456789abcdef0123456789abcdef');
  const svixSecret = 'whsec_' + svixSecretBytes.toString('base64');
  const svixPayload = JSON.stringify({ type: 'email.delivered', data: { email_id: 're_123', to: ['b@example.org'] } });
  const svixId = 'msg_test1';
  const svixTs = String(Math.floor(Date.UTC(2026, 0, 15, 12, 0, 0) / 1000));
  const svixSig = createHmac('sha256', svixSecretBytes).update(`${svixId}.${svixTs}.${svixPayload}`).digest('base64');
  const svixHeaders = { 'svix-id': svixId, 'svix-timestamp': svixTs, 'svix-signature': `v1,${svixSig}` };
  check('svix verify accepts valid signature', await verifyResendWebhook({ payload: svixPayload, headers: svixHeaders, secret: svixSecret, nowMs: Date.UTC(2026, 0, 15, 12, 0, 0) }));
  check('svix verify rejects tampered body', !(await verifyResendWebhook({ payload: svixPayload + ' ', headers: svixHeaders, secret: svixSecret, nowMs: Date.UTC(2026, 0, 15, 12, 0, 0) })));
  check('svix verify rejects stale timestamp', !(await verifyResendWebhook({ payload: svixPayload, headers: svixHeaders, secret: svixSecret, nowMs: Date.UTC(2026, 0, 15, 13, 0, 0) })));

  const resendEvent = parseResendEvent(JSON.parse(svixPayload));
  check('resend event parsed', resendEvent?.type === 'delivered' && resendEvent.providerMessageId === 're_123', resendEvent);
  check('resend unknown event → null', parseResendEvent({ type: 'email.opened', data: {} }) === null);

  /* ---------------- Events: SES via SNS fixtures ---------------- */
  const sesBounce = {
    Type: 'Notification',
    MessageId: 'sns-1',
    TopicArn: 'arn:aws:sns:us-east-1:123:ses',
    Message: JSON.stringify({
      notificationType: 'Bounce',
      bounce: {
        bounceType: 'Permanent',
        bounceSubType: 'General',
        bouncedRecipients: [{ emailAddress: 'gone@example.org', status: '5.1.1', diagnosticCode: 'smtp; 550 user unknown' }],
      },
      mail: { messageId: 'ses-msg-9' },
    }),
    Timestamp: '2026-01-15T12:00:00.000Z',
    SignatureVersion: '1',
    Signature: 'AAAA',
    SigningCertURL: 'https://sns.us-east-1.amazonaws.com/cert.pem',
  };
  const bounceEvents = parseSesNotification(sesBounce);
  check('ses bounce parsed (permanent, diagnostic)', bounceEvents.length === 1 && bounceEvents[0].type === 'bounced' && bounceEvents[0].bounceKind === 'permanent' && (bounceEvents[0].diagnosticCode?.includes('550') ?? false) && bounceEvents[0].providerMessageId === 'ses-msg-9', bounceEvents);
  const deliveryEvents = parseSesNotification({ notificationType: 'Delivery', delivery: { recipients: ['ok@example.org'], smtpResponse: '250 ok' }, mail: { messageId: 'ses-msg-10' } });
  check('ses delivery parsed (direct object)', deliveryEvents[0]?.type === 'delivered' && deliveryEvents[0].providerMessageId === 'ses-msg-10', deliveryEvents);
  const complaintEvents = parseSesNotification({ notificationType: 'Complaint', complaint: { complainedRecipients: [{ emailAddress: 'angry@example.org' }] }, mail: { messageId: 'ses-msg-11' } });
  check('ses complaint parsed', complaintEvents[0]?.type === 'complained', complaintEvents);

  check('sns string-to-sign is alphabetical field order', snsStringToSign(sesBounce as never).startsWith('Message\n{'), snsStringToSign(sesBounce as never).slice(0, 60));
  const badCert = await verifySnsMessage({ ...sesBounce, SigningCertURL: 'https://evil.example.com/cert.pem' });
  check('sns verify rejects non-amazonaws cert URL', badCert.ok === false, badCert);
  const badVersion = await verifySnsMessage({ ...sesBounce, SignatureVersion: '2' });
  check('sns verify rejects SignatureVersion 2', badVersion.ok === false, badVersion);

  // Full SNS RSA-SHA1 verification against a throwaway self-signed cert
  // (generated for this test only; the verifier does host pinning on the
  // cert URL + signature, not chain validation — see events.ts header).
  const snsTestCert = `-----BEGIN CERTIFICATE-----
MIIDLTCCAhWgAwIBAgIUBxmEtgFjT0EZH7EgsMVUk50Wes4wDQYJKoZIhvcNAQEL
BQAwJjEkMCIGA1UEAwwbc25zLnVzLWVhc3QtMS5hbWF6b25hd3MuY29tMB4XDTI2
MTEyNTE5Mjg1NloXDTI2MTEyNjE5Mjg1NlowJjEkMCIGA1UEAwwbc25zLnVzLWVh
c3QtMS5hbWF6b25hd3MuY29tMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKC
AQEAo1YeHpJNKcMvA+YrE8Pnk8y7H45etxx1hTiTCx9OJRsNJzITNO9hNGbHrfsp
C0fE+uhPwaj12oXVdao1vVnILgSxVNJsZvLDIlHv1i9rboNwgfWTZ/qMf4CvgwcF
4F28KK9UurGIkbd10czyL3BWOqFd6J4PN0Pt1vzhSV/o/b+4vy9oq7fDTYK4wGa7
lsGb9G7Yx4Vb6OOPeaopNeb0z3Uv8rXMOxZg0K4SVEq4Hxjnxi5eFReghQ7rbCMp
3vTYo9qGaOah1u0KU0nV2KiRW6r05SS4Jf0q3BK7yG73gUGbbQTAzw0Z+aJUwVVH
tIxsqI5QV/J0IfZ26UPBFn7HMQIDAQABo1MwUTAdBgNVHQ4EFgQUBGADD0vmIZyZ
0mLl3SyH2vc4v50wHwYDVR0jBBgwFoAUBGADD0vmIZyZ0mLl3SyH2vc4v50wDwYD
VR0TAQH/BAUwAwEB/zANBgkqhkiG9w0BAQsFAAOCAQEAJrecSybnI4ZqrDCOxnfT
7R2oRacFjX9FM6+EutHOZ4+TWDZuG2WEmD1KEo/oPuydjnuH+RCQcTuv2ro6SlMM
DkUfdCNkqyvrd3FlaRKr7QldWj+g5BTx7Cjn57Itmov9QTHgbuKLUXWzelwFtUxo
LwOPzQcbnjpKnetmmXpGMiFGaFWIPrXokBWy0FNMIaQyE9+rxedoG34gbDycReMN
QGd7j0joaNJrZFWBg24ZJYSKL4OUY0bdV1Gjc5+aILaTXlTdnyqmmtzED+vMD8UO
yX0/i/BgekicG+IcTjOQDaEjC4zqM23PB2A8QwNhSrOsP/k57AFEpM1/OLsTGgqS
bw==
-----END CERTIFICATE-----`;
  const snsTestKey = `-----BEGIN PRIVATE KEY-----
MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQCjVh4ekk0pwy8D
5isTw+eTzLsfjl63HHWFOJMLH04lGw0nMhM072E0Zset+ykLR8T66E/BqPXahdV1
qjW9WcguBLFU0mxm8sMiUe/WL2tug3CB9ZNn+ox/gK+DBwXgXbwor1S6sYiRt3XR
zPIvcFY6oV3ong83Q+3W/OFJX+j9v7i/L2irt8NNgrjAZruWwZv0btjHhVvo4495
qik15vTPdS/ytcw7FmDQrhJUSrgfGOfGLl4VF6CFDutsIyne9Nij2oZo5qHW7QpT
SdXYqJFbqvTlJLgl/SrcErvIbveBQZttBMDPDRn5olTBVUe0jGyojlBX8nQh9nbp
Q8EWfscxAgMBAAECggEACbLd4/vU+CNeYdFjgm9yC00vWU7XYfEfK1NyK8lmlv51
t/uZt111fKqTtcmBpOlUkX+E6N9zBdBHng6G1WEE6XKe4wYBqNVGb/3Ei4fSTcQh
RJ5D6/stJ48JHPMoTqvSNeo/Ujyjet+Vb+lHAjkd7apSTLNB/QqcD1WBvR0kVRja
YP76UeGeNfC5I3491uQf9kfDI7JztlAZeVogFAEHDUwjE01uBVSiAmK/O0KBZiO6
ycAWi4FFEK9d5GHJKaTnDhLsZB2jCUzOZBKx632CimgJ9Yhn5UkUlhv0awoTIu9d
iZy4o4z418Pqpj9LZfcHZqYIdKMtRcUzl+jyIosOyQKBgQDjFjfKLrEYtoKUSgja
7Zjl0ym8aTunGjN9kehw/MIy0ds2e3yJbq8yhyLrxU4Yya7hYNbW46CmlAX5VSve
UBlQHJjcAIMeNW/DhEpTK4fkhTCzMuwggvlUAm0ZsS1/V/zQCgCgQBQOelDYNKpz
QAjrWZ4dEXitYpDNmarjfafMnQKBgQC4IfyyVObSFuw0XjLmA3NSE//pMNMrM63h
U6L4UlUBx7Yr5Liyat4Yvd3NDvRr+rjOev49PtTHwEKiLZ30/YkXpNP486cIKFuV
GZeJ5n8KdFraecl0TEejdciYhQR5xbQzwVV8aJSQ9VGGaAdx3DHXtFlqZDOXH4rv
7FNtXpuepQKBgQCDpz7i9ZzwsecUZ7OokTUikQDSXcQaxeLyOuQilTdVVTsc5Ay4
dLYXuibxv6reThcYTRdg8AkUah7ohYtwUMnMGzg33AgoPFy2YnzgqQ0Y3Gr2iWBC
HQzFur5btc+l03IbfqEMRvoZxqoWHrpvJMHHCGbVfWqUQt+mgx+C0je1NQKBgQCK
Qqr2VR4EvsWaBOl/ITQke3P7a3gExodX3G9QurGt5oH5r4KoJeqi9V5orUQHGHpQ
QLZK0rT/UHQ4RryGyyF3qYKpOns/et5ZtJ+/Il5eQUQ/LJeCRgy8xqJbM/ZKYZOQ
ESnZgsWbmzkeDVsZudeLOpaxdo/ud/bhdLioNRPxKQKBgH7ZeG7sTbjCwD9HSdAP
0MYP8+jozsgy/cYtvXXKRQBcjEuRveDr4+CV0e/dzAugnXHGkbcxdXnj2iRfebCw
6P1REMdr24rbfIx2TKOJCfB95vnofyjFJxwhujbvRRJNtVkhlxYKwmK1WWC/UgY9
E+3gzI6PWnwe1Ynh8Yc/zMU3
-----END PRIVATE KEY-----`;
  const snsSigned: Record<string, unknown> = { ...sesBounce, Signature: '' };
  const signer = createSign('RSA-SHA1');
  signer.update(snsStringToSign(snsSigned as never));
  signer.end();
  snsSigned.Signature = signer.sign(snsTestKey, 'base64');
  const snsOk = await verifySnsMessage(snsSigned, { certFetch: async () => snsTestCert });
  check('sns verify accepts a correctly signed message', snsOk.ok === true, snsOk);
  const snsTampered = await verifySnsMessage({ ...snsSigned, Message: (snsSigned.Message as string) + ' ' }, { certFetch: async () => snsTestCert });
  check('sns verify rejects a tampered message', snsTampered.ok === false, snsTampered);

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures > 0) process.exit(1);
}

main().catch((err) => {
  console.error('test crashed:', err);
  process.exit(1);
});
