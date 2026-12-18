'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const R = require('../src/core/radar.js');

const NOW = Date.UTC(2026, 11, 19, 8, 0, 0);

function user(handle, extra) {
  return { result: Object.assign({ rest_id: `u_${handle}`, is_blue_verified: false, legacy: { screen_name: handle, name: `${handle} name`, followers_count: 1500 } }, extra || {}) };
}

function tweet(id, handle, legacy, extra) {
  return Object.assign({
    __typename: 'Tweet',
    rest_id: id,
    core: { user_results: user(handle) },
    views: { count: '4200' },
    legacy: Object.assign({
      id_str: id,
      created_at: 'Sat Dec 19 06:00:00 +0000 2026',
      full_text: `正文 ${id}`,
      favorite_count: 10,
      reply_count: 2,
      retweet_count: 3,
      quote_count: 1,
      bookmark_count: 4,
      lang: 'zh',
      conversation_id_str: id,
      entities: { urls: [] },
    }, legacy || {}),
  }, extra || {});
}

function entry(entryId, tw, promoted) {
  const itemContent = { tweet_results: { result: tw } };
  if (promoted) itemContent.promotedMetadata = { advertiser_results: {} };
  return { entryId, content: { itemContent } };
}

test('推文事实：保留未知值（浏览量、粉丝数缺失为 null，而不是 0 或丢弃）', () => {
  const tw = tweet('100', 'alice', {}, { views: { state: 'Enabled' } });
  delete tw.core.user_results.result.legacy.followers_count;
  const f = R.extractTweetFacts(tw, { now: NOW });
  assert.equal(f.views, null);
  assert.equal(f.authorFollowers, null);
  assert.equal(f.likes, 10);
  assert.equal(f.authorVerified, false);
  assert.equal(R.extractTweetResult(tw), null, '上游函数仍按原行为丢弃浏览量未知的推文');
  const noCounts = R.extractTweetFacts(tweet('101', 'bob', { favorite_count: undefined, bookmark_count: undefined }));
  assert.equal(noCounts.likes, null);
  assert.equal(noCounts.bookmarks, null);
});

test('推文事实：类型、回复、媒体、外链、语言与 URL', () => {
  const tw = tweet('200', 'carol', {
    in_reply_to_status_id_str: '199',
    in_reply_to_screen_name: 'dave',
    in_reply_to_user_id_str: 'u_dave',
    lang: 'und',
    entities: { urls: [{ expanded_url: 'https://example.com/report' }] },
    extended_entities: { media: [{ type: 'photo' }, { type: 'video' }] },
  });
  const f = R.extractTweetFacts(tw, { now: NOW });
  assert.equal(f.contentKind, 'reply');
  assert.equal(f.isReply, true);
  assert.equal(f.inReplyToHandle, 'dave');
  assert.equal(f.inReplyToStatusId, '199');
  assert.equal(f.hasImage, true);
  assert.equal(f.hasVideo, true);
  assert.equal(f.hasLink, true);
  assert.equal(f.lang, null, 'und 视为未知');
  assert.equal(f.url, 'https://x.com/carol/status/200');
  assert.equal(f.source, 'graphql');
  const permalinkOnly = R.extractTweetFacts(tweet('201', 'carol', { entities: { urls: [{ expanded_url: 'https://x.com/eve/status/5' }] } }));
  assert.equal(permalinkOnly.hasLink, false, '引用帖的站内链接不算外链');
});

test('推文事实：长推文 note_tweet、引用帖与被引用正文', () => {
  const quoted = tweet('300', 'quoted_author', { full_text: '被引用的观点 https://t.co/abc' });
  const tw = tweet('301', 'frank', { full_text: '截断…', is_quote_status: true, quoted_status_id_str: '300' }, {
    note_tweet: { note_tweet_results: { result: { text: '这是完整的长推文正文' } } },
    quoted_status_result: { result: quoted },
  });
  const f = R.extractTweetFacts(tw);
  assert.equal(f.text, '这是完整的长推文正文');
  assert.equal(f.contentKind, 'quote');
  assert.equal(f.isQuote, true);
  assert.equal(f.quotedStatusId, '300');
  assert.equal(f.quotedText, '被引用的观点');
  assert.equal(f.quotedAuthorHandle, 'quoted_author');
});

test('时间线事实：广告保留并标注、转帖同时提取原帖、被引用推文不继承广告标记', () => {
  const original = tweet('400', 'origin_author', { full_text: '原帖内容' });
  const rt = tweet('401', 'retweeter', { full_text: 'RT @origin_author: 原帖内容', retweeted_status_result: { result: original } });
  const quotedInAd = tweet('402', 'innocent', { full_text: '被广告引用的帖子' });
  const ad = tweet('403', 'brand', { full_text: '春季置业节', is_quote_status: true }, { quoted_status_result: { result: quotedInAd } });
  const normal = tweet('404', 'normal', {}, { views: undefined });
  const json = {
    data: { home: { home_timeline_urt: { instructions: [{ entries: [
      entry('tweet-401', rt),
      entry('promoted-tweet-403', ad, true),
      entry('tweet-404', normal),
    ] }] } } },
  };
  const facts = R.extractTimelineFacts(json, NOW);
  const byId = Object.fromEntries(facts.map((f) => [f.id, f]));
  assert.ok(byId['400'], '转帖的原帖被提取');
  assert.equal(byId['401'].isRetweet, true);
  assert.equal(byId['401'].contentKind, 'retweet');
  assert.equal(byId['403'].isPromoted, true);
  assert.equal(byId['402'].isPromoted, false);
  assert.equal(byId['404'].views, null);
  const upstream = R.extractTimelineTweets(json).map((t) => t.id);
  assert.ok(!upstream.includes('403'), '上游雷达仍剔除广告');
});

test('时间线事实：同一推文多次出现时合并已知值', () => {
  const a = tweet('500', 'g', {}, { views: undefined });
  const b = tweet('500', 'g', {}, { views: { count: '9000' } });
  const facts = R.extractTimelineFacts({ list: [{ tweet_results: { result: a } }, { tweet_results: { result: b } }] }, NOW);
  assert.equal(facts.length, 1);
  assert.equal(facts[0].views, 9000);
  assert.equal(R.extractTweetFacts({ __typename: 'TweetTombstone' }), null);
});
