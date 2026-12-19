// tests/live-agreement.test.js
// Unit tests for LocalAgreement-3 stabilization, trailing-period deferral, and caption formatting.
const assert = require('node:assert/strict');
const test = require('node:test');
const {
    addMissingPunctSpace,
    stripTrailingPeriod,
    lowercaseContinuation,
    formatJoinPiece,
    isCjkDominant,
    createPhraseAgreement
} = require('../stt/live-agreement');

test('addMissingPunctSpace inserts space after sentence punctuation without breaking decimals or initials', () => {
    assert.equal(addMissingPunctSpace('feedback.And it works'), 'feedback. And it works');
    assert.equal(addMissingPunctSpace('Wait?Yes please!Now'), 'Wait? Yes please! Now');
    assert.equal(addMissingPunctSpace('version 3.14 is out'), 'version 3.14 is out');
    assert.equal(addMissingPunctSpace('wait...And then'), 'wait...And then');
    assert.equal(addMissingPunctSpace('U.S.Economy'), 'U.S.Economy');
    assert.equal(addMissingPunctSpace('see node.js docs'), 'see node.js docs');
});

test('stripTrailingPeriod only removes a single tentative period', () => {
    assert.deepEqual(stripTrailingPeriod('Hello world.'), { text: 'Hello world', stripped: true });
    assert.deepEqual(stripTrailingPeriod('Wait...'), { text: 'Wait...', stripped: false });
    assert.deepEqual(stripTrailingPeriod('Are you sure?'), { text: 'Are you sure?', stripped: false });
    assert.deepEqual(stripTrailingPeriod('Nice!'), { text: 'Nice!', stripped: false });
    assert.deepEqual(stripTrailingPeriod('Talk to Dr.'), { text: 'Talk to Dr.', stripped: false });
    assert.deepEqual(stripTrailingPeriod('In the U.S.'), { text: 'In the U.S.', stripped: false });
    assert.deepEqual(stripTrailingPeriod('For example e.g.'), { text: 'For example e.g.', stripped: false });
});

test('lowercaseContinuation preserves I contractions and acronyms', () => {
    assert.equal(lowercaseContinuation('And then we leave'), 'and then we leave');
    assert.equal(lowercaseContinuation('Entonces seguimos'), 'entonces seguimos');
    assert.equal(lowercaseContinuation('I think so'), 'I think so');
    assert.equal(lowercaseContinuation("I'm ready"), "I'm ready");
    assert.equal(lowercaseContinuation('API latency dropped'), 'API latency dropped');
});

test('formatJoinPiece holds mid-session dots and continues without leading space before punctuation', () => {
    assert.deepEqual(formatJoinPiece('', 'Hello world.', { isSentenceEnd: false }), { piece: 'Hello world', strippedDot: true });
    assert.deepEqual(formatJoinPiece('Hello world', 'And more.', { isSentenceEnd: false }), { piece: ' and more', strippedDot: true });
    assert.deepEqual(formatJoinPiece('Hello world', '.', { isSentenceEnd: true }), { piece: '.', strippedDot: false });
    assert.deepEqual(formatJoinPiece('Hello world', '?', { isSentenceEnd: true }), { piece: '?', strippedDot: false });
    assert.deepEqual(formatJoinPiece('Hello world.', 'Next sentence.', { isSentenceEnd: true }), { piece: ' Next sentence.', strippedDot: false });
    assert.deepEqual(formatJoinPiece('Hello world', 'I agree.', { isSentenceEnd: true }), { piece: ' I agree.', strippedDot: false });
});

test('isCjkDominant detects Chinese/Japanese text cleanly', () => {
    assert.equal(isCjkDominant('你好世界这是一个测试'), true);
    assert.equal(isCjkDominant('Hello world testing'), false);
    assert.equal(isCjkDominant(''), false);
});

test('createPhraseAgreement commits stable prefix under LA-3 with holdTail=2 and avoids duplicating punctuated tail', () => {
    const ag = createPhraseAgreement({ agreeN: 3, holdTail: 2 });

    // Pass 1 & 2 build history without committing.
    assert.deepEqual(ag.update('hello world this is'), { stableAppend: '', draft: 'hello world this is' });
    assert.deepEqual(ag.update('hello world this is a'), { stableAppend: '', draft: 'hello world this is a' });
    // Pass 3: common prefix of length 4 ("hello world this is"), holdTail=2 -> commits "hello world".
    assert.deepEqual(ag.update('hello world this is a test'), { stableAppend: 'hello world', draft: 'this is a test' });
    assert.equal(ag.committedCount, 2);

    // Pass 4: common prefix grows to 5 -> commits "this".
    assert.deepEqual(ag.update('hello world this is a test now'), { stableAppend: 'this', draft: 'is a test now' });
    // Final pass emits only remaining uncommitted tail.
    assert.deepEqual(ag.finalize('Hello world this is a test now.'), { tail: 'is a test now.' });
    assert.equal(ag.committedCount, 0);

    // Punctuation-only update on the final committed word emits just the punctuation mark.
    const ag2 = createPhraseAgreement({ agreeN: 2, holdTail: 0 });
    ag2.update('good morning');
    assert.deepEqual(ag2.update('good morning'), { stableAppend: 'good morning', draft: '' });
    assert.deepEqual(ag2.finalize('Good morning.'), { tail: '.' });
});

test('createPhraseAgreement keeps CJK output in draft without injecting word spaces', () => {
    const ag = createPhraseAgreement({ agreeN: 2, holdTail: 0 });
    assert.deepEqual(ag.update('今天天气'), { stableAppend: '', draft: '今天天气' });
    assert.deepEqual(ag.update('今天天气很好'), { stableAppend: '', draft: '今天天气很好' });
    assert.deepEqual(ag.finalize('今天天气很好。'), { tail: '今天天气很好。' });
});
