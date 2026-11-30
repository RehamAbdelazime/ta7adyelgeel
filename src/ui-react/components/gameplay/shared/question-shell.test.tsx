import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChoiceCard } from './question-shell';
import { translate } from '../../../../game-core/localization/translations';

describe('command-only cup choice cards', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`renders each actual chat command once in ${locale}, including the exclamation mark`, () => {
      for (const number of [1, 2, 3]) {
        const command = `!${number}`;
        const markup = renderToStaticMarkup(
          <div dir={locale === 'ar' ? 'rtl' : 'ltr'}>
            <ChoiceCard command={command} label={String(number)} tone="cyan" numberOnly answerCount={7}
              resultState={number === 2 ? 'correct' : 'pending'} />
          </div>,
        );
        expect(markup).toContain(`data-option-number="${number}"`);
        expect(markup).toContain(`<span dir="ltr">${command}</span>`);
        expect(markup.split(command)).toHaveLength(2);
        expect(markup).not.toContain(`>${number}</span>`);
        expect(markup).toContain('qshell-vote-count');
        expect(markup).toContain(number === 2 ? 'gameplay-choice-result-correct' : 'gameplay-choice-result-pending');
      }
    });
  }

  it('keeps regular answer cards unchanged', () => {
    const markup = renderToStaticMarkup(<ChoiceCard command="!2" label="Egypt" tone="cyan" />);
    expect(markup).toContain('<strong dir="ltr">!2</strong>');
    expect(markup).toContain('>Egypt</span>');
  });

  it('uses the requested game name in both the registry title and tutorial title', () => {
    expect(translate('en', 'minigame.luckyCup.title')).toBe('Feen el seniora');
    expect(translate('en', 'tutorial.name.lucky.cup')).toBe('Feen el seniora');
    expect(translate('ar', 'minigame.luckyCup.title')).toBe('فين السنيورة');
    expect(translate('ar', 'tutorial.name.lucky.cup')).toBe('فين السنيورة');
  });
});
