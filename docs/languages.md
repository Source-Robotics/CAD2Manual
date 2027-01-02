# Languages

A manual can be read in more than one language. Readers choose it on the cover or in the settings, and the page remembers it. The PDF, the
video and the clips are made in one language at a time.

There are two kinds of words, and each has its own table of translations:

| Words | Where the translations are | Who makes them |
|---|---|---|
| of your manual: titles, texts, notes, names of parts | `lang\de.json` in the work folder, beside `steps.json` | you, for each manual |
| of the page: buttons, settings, "Step 3 of 27" | `player\src\lang\de.json` | once for everybody, see [below](#a-new-language-for-the-page) |

Your steps file stays as it is, in the language you wrote it in. `tools\translate.mjs` does the work on the first table. It needs
Node and none of the packages, and it sends nothing anywhere.

## Translate a manual

Finish the manual first: every text you change later has to be translated again. Languages are named by their code: `de` German,
`fr` French, `es` Spanish, `pt-BR` the Portuguese of Brazil.

**1. Write out what there is to translate**

```powershell
node tools\translate.mjs --data work\turntable --lang de --export work\turntable\turntable-de.json
```

With a name that ends in `.csv` you get a table for Excel or Google Sheets instead. An Excel that puts everything into one column
reads it right with Data > From Text/CSV.

**2. Have it translated**

Each text has an empty field `translation`. A JSON file says itself how it is to be filled in, so that is all a translator needs. For a
table the command prints these instructions under "For the translator": send them along.

- **A person** writes into the field, or into the column `translation (de)` of the table, and sends the file back. The column
  `where` names the step, so it helps to have the manual open beside it.
- **An AI** gets the whole file and the sentence "Fill in this file and give it back as JSON." Save the answer as a file. An answer
  of the form `{ "Base plate": "Grundplatte" }` is fine too. You decide which AI gets your texts; think of that when a machine is
  still secret.

**3. Take it in**

```powershell
node tools\translate.mjs --data work\turntable --lang de --import work\turntable\turntable-de.json
```

Every translation is looked at before it is taken. It is left out, and you see it with the reason, when something is missing in it that
has to stay the same, or has become another one: a number, a size (`M3×8`, `5 mm`), a code or a word printed on a part (`ON`, `J6`), a
web address, or a word in `{braces}`. `2,5 mm` for `2.5 mm` is fine in a language that writes a decimal comma. Also left out are texts
that the manual does not have. Put the file right and import it again; what is in already does no harm. When a translation is right as
it is, for example "two" for "2", `--force` takes it. Empty fields are passed over, so you can also take in a file that is half done.

**4. Let readers choose it**

```powershell
node tools\translate.mjs --data work\turntable --lang de --add
```

This puts `de` into [`languages`](file-formats.md#stepsjson) of `steps.json`. Open the manual and read it once from the first step
to the last. Long words are the usual trouble: look at the narrow window of a phone too. If the manual is on a web site, make its
[folder](pictures-video-pdf.md#put-a-manual-on-a-web-site) again. To take the language away from the readers, take its code out of
`languages`; the table stays.

**5. Have it checked**

Somebody who knows the language and the machine reads it all. Then say so:

```powershell
node tools\translate.mjs --data work\turntable --lang de --checked
```

For somebody who wants to correct it in a table, `--export check.csv --all` writes every text with its translation, and `--import`
takes the changes.

## What "checked" means for readers

| | Not checked | Checked |
|---|---|---|
| a reader whose browser is set to this language | gets the original, and is offered the translation | gets the translation |
| what the page says about it | nobody has checked it, a computer may have made it, and the original counts when something looks wrong | nothing |
| warnings | have a button that shows the original, and the PDF prints it under them | show the translation |

A wrong word in a warning can break a part or hurt somebody, so say `--checked` only when it is true.

The mark belongs to the texts as they were read. When you import one that is new or different, the tool takes the mark away and says
so.

## When a text changes

A translation belongs to the exact text it was made for. When you change a text, readers of the other languages see the new one as
you wrote it, never the translation of what it said before. Ask how far a language is:

```powershell
node tools\translate.mjs --data work\turntable --lang de
```

```text
German (de): 79 texts, 78 translated, 1 missing, 1 no longer used. Not checked. Readers can choose it.
Readers see the missing texts as they are written in the steps file.

Missing:
  "Mount the small stepper motor"
      step 4
      before:     "Mount the stepper motor"
      translated: "Schrittmotor ansetzen"
```

Without `--lang` it prints one line for every language. `--export` now writes only what is missing, and with a small change the old
text and its translation, as `was`. The translator then changes two words instead of starting again, and the rest stays as it was
checked.

The old translations stay in the table for that reason, at its end. `--clean` takes them out.

A [new version of the CAD](review-and-rules.md#when-the-cad-changes) leaves `lang\` as it is, and says at its end how many texts
have no translation now. The same table serves the version before, so `--back` finds its translations there, unless you used
`--clean` in between. The table as it was before the last command that changed it lies beside it, as `de.json.bak`.

## Try it

The example comes with its German. Make the [finished turntable](../examples/README.md), then:

```powershell
node tools\translate.mjs --data work\turntable --lang de --import examples\turntable.de.json --add
node player\serve.mjs --data work\turntable
```

`?lang=de` in the address opens it in German for everybody, for example `http://127.0.0.1:8130/?lang=de`.

## All options

| Option | What it does |
|---|---|
| `--lang <code>` | the language. Alone: how far it is |
| `--export <file>` | what is missing, as `.json` or `.csv`; with `--all` every text. With `--force` also over a file that was exported before; nothing else is ever written over |
| `--import <file>` | takes translations in, from `.json` or `.csv`; with `--force` also those that were doubted |
| `--checked`, `--not-checked` | somebody has read it; or not |
| `--clean` | takes out the translations of texts that the manual no longer has |
| `--add` | lets readers choose the language |
| `--steps <name>` | another steps file in the work folder than `steps.json` |
| `--json` | prints the figures for a program |

Several go in one command: `--import turntable-de.json --checked --add`. The exit code is 2 when some translations were left out, 1
when something could not be done.

The table itself is a [plain file](file-formats.md#translations) with one text in a line, in the order of the manual, so you can
correct a word in an editor and compare two versions.

## When your manual is not in English

Write its language into `steps.json`, for example `"language": "de"`. The page, the PDF and the video then speak German around your
German texts, and English becomes a translation like any other (`--lang en`). The planner itself writes its titles and texts in
English, so this is for a manual whose texts you wrote yourself.

## A new language for the page

Without a table of its own a language has your texts translated and the buttons in English; the tool tells you so. To add one:

1. Copy `player\src\lang\de.json` to the code of your language, for example `fr.json`, and change `"language"` in it.
2. Translate what stands on the right. The English on the left is the key: leave it exactly as it is.
3. Keep the words in braces, such as `{n}`; they may stand wherever your language wants them.
4. A text that counts has one form for each kind of number your language tells apart, such as
   `"{n} steps": { "one": "{n} Schritt", "other": "{n} Schritte" }`. Polish, for example, also needs `few` and `many`. The names are
   those of the [plural rules of Unicode](https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html);
   `other` has to be there.
5. Keep buttons short, and write what people in your language read on other pages. Instructions are neutral; the German ones are in
   the infinitive, without "du" and "Sie".
6. Build the page with `npm --prefix player run build` and look at it, in a window as narrow as a phone too, and at a page of the
   PDF.

What is missing in the table stays English, so an unfinished one does no harm. Add the file to a pull request
([how](development.md#contributing)) and say who has read it.

## What is not translated

- The review page, the questions of the planner and your remarks. They are for you, in the language of the steps file and in
  English.
- What the tools print.
- What stands in your photos and drawings, and the pages your links lead to.
- Names that have no words in them: `M3×8`, `608ZZ`.

Languages that are written from right to left, such as Arabic and Hebrew, can be put in, but the page, the PDF and the video are not
laid out for them.
