/** Names up to this long are left whole: there is hardly anything to leave out of them. */
const WHOLE_NAME = 14;
/** How far from its end the end of a name may start. */
const END_REACH = 10;
/** The end of a name that has no separator there. */
const PLAIN_END = 6;

const SEPARATORS = /[-._ ]/;
/** The end of a domain, which hosts share: "web-01.example.com" is told by its start. */
const DOMAIN_END = /\.\p{L}+(:\d+)?$/u;
const RIGHT_TO_LEFT = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;

/**
 * A long name in two parts, for a row too narrow for all of it: the end, from
 * a separator on, is what tells "customer-east-prod-web-01" from its
 * neighbours. Undefined for a name that is only ever cut at its end.
 */
export function hostNameParts(name: string): { start: string; end: string } | undefined {
  const letters = Array.from(name);
  if (letters.length <= WHOLE_NAME || RIGHT_TO_LEFT.test(name) || DOMAIN_END.test(name)) return undefined;
  const from = letters.length - END_REACH;
  const separator = letters.findIndex(
    (letter, index) => index >= from && index < letters.length - 1 && SEPARATORS.test(letter),
  );
  const at = separator < 0 ? letters.length - PLAIN_END : separator;
  return { start: letters.slice(0, at).join(''), end: letters.slice(at).join('') };
}
