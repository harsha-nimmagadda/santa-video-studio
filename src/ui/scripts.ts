/** Prompter scripts. Every template must read naturally with no name and no gifts. */
import { joinNames, parseNames } from './settings';

interface Ctx {
  /** "Mia and Leo", or "" when unknown. */
  names: string;
  many: boolean;
  /** "a red bike and a puzzle", or "" */
  gifts: string;
}

export interface ScriptTemplate { id: string; name: string; write(ctx: Ctx): string }

const hello = (c: Ctx) => (c.names ? `Ho ho ho! Hello, ${c.names}!` : 'Ho ho ho! Hello there!');
const you = (c: Ctx) => (c.many ? 'you all' : 'you');

export const templates: ScriptTemplate[] = [
  {
    id: 'greeting',
    name: 'Short hello',
    write: (c) =>
      [
        hello(c),
        "It's Santa, calling all the way from the North Pole.",
        `I just wanted to wish ${you(c)} a very merry Christmas.`,
        'Be kind, be happy, and save me a mince pie!',
        'Ho ho ho! Merry Christmas!',
      ].join('\n\n'),
  },
  {
    id: 'gifts',
    name: 'About the gifts',
    write: (c) =>
      [
        hello(c),
        'The elves and I have been very busy in the workshop.',
        c.gifts
          ? `I checked my list, then I checked it twice, and I see ${c.gifts}.`
          : 'I checked my list, then I checked it twice, and there is something special for you.',
        `I do hope ${you(c)} will love it.`,
        'Now, the reindeer are stamping their hooves, so I must be off.',
        'Merry Christmas!',
      ].join('\n\n'),
  },
  {
    id: 'good',
    name: 'Good this year',
    write: (c) =>
      [
        hello(c),
        `I've been looking at the Nice List, and there ${c.many ? 'you all are' : 'you are'}, right near the top.`,
        "I heard how you've been helping, sharing and trying your very best.",
        'Even on the days when it was hard. Those count the most.',
        ...(c.gifts ? [`So I've packed something in my sack for ${you(c)}: ${c.gifts}.`] : []),
        "I'm very proud of you. Merry Christmas!",
      ].join('\n\n'),
  },
  {
    id: 'bedtime',
    name: 'Christmas Eve bedtime',
    write: (c) =>
      [
        hello(c),
        "It's Christmas Eve, and my sleigh is all loaded up.",
        'Rudolph says your roof is a very good one for landing.',
        c.gifts ? `I've got ${c.gifts} tucked safely in my sack.` : "I've got a surprise tucked safely in my sack.",
        'But I can only visit when children are fast asleep.',
        'So brush those teeth, snuggle down, and close your eyes.',
        `Goodnight${c.names ? `, ${c.names}` : ''}. See you next year!`,
      ].join('\n\n'),
  },
];

export function writeScript(id: string, name: string, giftLabels: string[]): string {
  const names = parseNames(name);
  const gifts = giftLabels.map((g) => g.trim()).filter(Boolean);
  const template = templates.find((t) => t.id === id) ?? templates[0]!;
  return template.write({ names: joinNames(names, 'and'), many: names.length > 1, gifts: joinNames(gifts, 'and') });
}
