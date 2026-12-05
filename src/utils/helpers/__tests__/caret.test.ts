import { getCaretAfterEdit, mapCaretToFormatted } from "../caret";

describe("getCaretAfterEdit", () => {
  test.each([
    ["typing at the end", "010-12", "010-123", 7],
    ["inserting in the middle", "010-1234", "010-19234", 6],
    ["deleting in the middle", "010-1234", "010-134", 5],
    ["inserting a repeated digit", "010-1134", "010-11134", 7],
    ["clearing the field", "010-1234", "", 0],
    ["first keystroke", "", "0", 1],
  ])("%s", (_, prev, next, expected) => {
    expect(getCaretAfterEdit(prev, next)).toBe(expected);
  });
});

describe("mapCaretToFormatted", () => {
  test.each([
    ["dash moves after the caret on insert", "010-19234", 6, "010-192-34", 6],
    ["dash moves after the caret on delete", "010-192-34", 5, "010-923-4", 5],
    [
      "caret right after a new dash stays after the digit",
      "010123",
      6,
      "010-123",
      7,
    ],
    ["caret at the start", "0101234", 0, "010-1234", 0],
    ["digits only to digits only", "0101", 4, "0101", 4],
    ["empty formatted text", "010", 3, "", 0],
  ])("%s", (_, typed, caret, formatted, expected) => {
    expect(mapCaretToFormatted(typed, caret, formatted)).toBe(expected);
  });
});
