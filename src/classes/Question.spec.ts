import { Answer } from './Answer';
import { Question } from './Question';

describe('Question', () => {
  it('normalizes RegExp validators and preserves validation behavior', () => {
    const question = new Question('Enter digits');
    question.setValidator(/^\d+$/);

    expect(question.validatorSpec()).toEqual({
      type: 'regex',
      pattern: '^\\d+$',
      flags: '',
    });
    expect(question.isAnswerValid(new Answer('1234'))).toBe(true);
    expect(question.isAnswerValid(new Answer('12ab'))).toBe(false);
  });

  it.each([
    [true, true, false],
    [false, false, true],
    [undefined, true, true],
  ])(
    'validates answers with and without attachments for hasAttachment=%s',
    (value, withAttachment, withoutAttachment) => {
      const question = new Question('Reply', { validator: { type: 'hasAttachment', value } });
      const answerWithAttachment = new Answer('', {
        attachment: {
          name: 'example',
          extension: 'txt',
          type: 'text/plain',
          url: 'example.txt',
          size: 0,
        },
      });

      expect(question.isAnswerValid(answerWithAttachment)).toBe(withAttachment);
      expect(question.isAnswerValid(new Answer('Text reply'))).toBe(withoutAttachment);
    },
  );
});
