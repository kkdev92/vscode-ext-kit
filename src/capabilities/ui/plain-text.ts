/**
 * Text for a message that VS Code would otherwise search for links.
 *
 * VS Code draws `[label](target)` as a link in the text of a notification or a
 * progress notification, in the prompt of a pick or an input, in the validation
 * message of an input and in the detail of a language status item. The target
 * can be a web page, a file or a `command:`, and a click on the last one runs
 * that command. A file name, a setting of the workspace or an error from another
 * program can hold this form, and the user then sees a link that the extension
 * did not write.
 *
 * Pass a message with such a part through this function. It puts a zero-width
 * space between the two brackets that make the link, so the message reads the
 * same and stays text. A modal dialog shows text only; the message can be
 * passed through all the same. Do not use it for a message whose links are the
 * extension's own.
 *
 * @example
 * ```ts
 * context.notify.warn(plainText(`${fileName} could not be read.`), { wait: false });
 * ```
 */
export function plainText(message: string): string {
  return message.replaceAll('](', `]${ZERO_WIDTH_SPACE}(`);
}

/** U+200B. Built from its number: in the source, the character itself cannot be seen. */
const ZERO_WIDTH_SPACE = String.fromCharCode(0x200b);
