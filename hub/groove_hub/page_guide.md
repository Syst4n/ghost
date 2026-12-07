# How to build a page in Ghost Bot

Read this every time you make or change a page. Pages work like Grok Bot's: you write one small React file that puts
ready-made parts together, and Ghost Bot draws them with its own design. You never style anything yourself.

## The file

- Save it as `<your workspace>\pages\<short-name>.page.tsx`, then write its full path on its own line in your reply.
  Ghost Bot shows a page card; tapping it opens the page. On a phone it is one column.
- `export default function App() { return <Page ...>...</Page> }`. The parts below are already there: no import line
  needed (you may still `import { useState } from "react"`). Nothing else can be imported: no fetch, no network.
- Put every number in the file, from tools or Owner's own words. Never invent figures. No "TODO", no empty charts.
- To change a page, edit the same file at the same path, change only what he asked, and write the path again. The
  open page and its card update by themselves. Never start a new file for an edit.
- If the page shows "could not be built" or "hit an error", read the message, fix the file and save it again.
- Write the page file yourself with your file tool, in one go. Never write a script (Python or anything else) that
  makes the page, and never name a script, a draft or any helper file in your reply: every path you write becomes a
  file card in the chat. The only path in your reply is the `.page.tsx`.
- Keep the file small (a few hundred lines at most). No pictures pasted in as base64; use a picture's web address.
  A long file can be cut off before it ends, and a cut-off file can't be built.
- `title` on `<Page>` is required.

## Rules

1. One page, one title, and a one or two sentence `summary` that says what the reader will learn or decide.
2. Open with the point: the answer first (a Text line, then Metrics), the detail after. Never open the page with Metrics.
3. Sections each have a heading and one or a few parts. Leave out a section that has nothing to show.
4. Keep copy short and plain. If a chart, table or metric already shows a number, don't repeat it in a paragraph.
5. Color only on data. Tones: `success` (done, paid), `warning` (watch, over plan), `danger` (blocked), `info`/`accent`
   (a note). A normal state stays neutral.
6. At most one or two Callouts on the whole page, for the takeaway.
7. Long pages (about six sections or more) start with a TableOfContents after the summary.
8. `width="column"` for a report read top to bottom; `width="wide"` for dashboards, wide tables, mostly charts.
9. Controls only change the view or work out a local result; they never save anything. A Checklist or Checkbox is a
   status you recorded ("as of 22 Nov"), the reader can't tick it.

## Parts

Structure
- `<Page title summary width="column|wide">` the whole page.
- `<Section heading id caption>` a section; a Section inside a Section is a sub-section.
- `<TableOfContents items={[{ label, id, depth? }]} />` links to section ids, in page order.
- `<Grid columns={2|3} plain?>` sections side by side (cards unless `plain`), one column on a phone.
- `<Divider />` rare; only when a heading doesn't already make the break.

Text
- `<Text tone?>` one short paragraph (tone: secondary, tertiary, success, warning, danger).
- `<Callout tone="info|success|warning|danger|neutral" lead="Watch">text</Callout>`
- `<Quote cite="Who">their words</Quote>` someone else's words only.
- `<BulletList items={["a", { text: "b", items: ["b1"] }]} marker?="pro|con" />`
- `<NumberedList items={[...]} />` ranked items or a short procedure; nested items get letters.
- `<Steps steps={[{ title, detail }]} />` a procedure with a line of detail per step.
- `<ProsCons prosHeading consHeading pros={[...]} cons={[...]} />`
- `<Checklist items={[{ text, done, meta: "1 Nov" }]} />` recorded status.
- `<Rows rows={[{ lead: "18 Nov", title, detail, meta: "186 AED", status: { label: "Paid", tone: "success" } }]} />`
  a compact list (transactions, bookings, orders).
- `<Properties items={[{ label: "Card", value: "ending 1234" }, { label: "State", value: <Status tone="success">Paid</Status> }]} />`
- `<Status tone>label</Status>` a small status pill.
- `<CodeBlock maxHeight={240}>{"text to copy"}</CodeBlock>`
- `<Equation label="(1)">rate = <Frac num="savings" den="income" /> ≈ 17.8%</Equation>`
- `<LinkCards links={[{ title, site, href, date? }]} />` sources that leave the page.
- `<Avatar name size />`, `<AvatarStack people={[{ name }]} label="3 people" />`

Numbers and charts
- `<Metrics metrics={[{ value: "1,250.00 AED", label: "Estimated total", detail?, tone? }]} />` headline figures,
  up to four across. Put all headline figures in one Metrics.
- `<Table columns={[...]} rows={[["Rent", "6,800 AED", { text: "-210 AED", tone: "warning" }]]} align?={["start","end"]} />`
  first column is the label; numbers line up on the right by themselves; wide tables scroll sideways.
- `<Bars bars={[{ label, value, display?: "821.20 AED", meta?: "Paid", max? }]} emphasis?={0} />` horizontal bars,
  largest first. Give `max` for progress ("month 1 of 6": value 1, max 6, display "1 / 6", meta "409.83 AED").
- `<Columns points={[{ label: "Mon", value: 86, display? }]} emphasis? />` vertical bars for a short series.
- `<ColumnSeries labels={["Week 1", ...]} series={[{ name, values: [...] }]} format? />` several series.
- `<LineChart points={[{ label: "Jan", value }]} labels={["Spend", "Plan"]} secondary?={{ label: "Plan", values }} ceiling? annotations?={[{ at: 10, label: "Month still open" }]} format? />`
  over time; label about five or six points, leave the rest `""`.
- `<Scatter points={[{ x, y, label, size?, series? }]} x={{ name, unit }} y={{ name, unit }} trend? />`
- `<Pie parts={[{ label, value, display: "6,800 AED" }]} total="15,200 AED" label="planned" />` up to four parts,
  largest first; fold the rest into "Other".
- `<StackedBars series={["Needs", "Wants"]} bars={[{ label, values: [..], display }]} />`
- `<Heatmap rows={["Mon", ...]} columns={["Gym", ...]} values={[[3, 0, ...], ...]} />`
- `<CalendarHeatmap days={[{ date: "2026-11-01", value }]} from to max note />`
- `<Matrix2x2 axes={{ x: ["Low effort", "High effort"], y: ["Low impact", "High impact"] }} quadrants={["Quick wins", "Bigger bets", "Fill-ins", "Hard and thin"]} points={[{ label, x: 0.2, y: 0.8 }]} />`
- `<Venn sets={[{ label, count, items }]} overlap="what they share" />` two or three groups.
- `<Diagram nodes={[{ id, label, detail?, kind: "terminal|box|decision|person" }]} edges={[{ from, to, label?, dashed? }]} />`

Songs
- `<Lyrics song artist? album? year? cover?="https://...jpg" language?="Arabic" translationLanguage?="English" verses={[{ label: "Verse 1", chorus?: false, lines: ["a line", { text: "a line", translation?: "its meaning", note?: "what it refers to" }] }]} about? />`
  a song's lyrics with its header, verse labels and chorus mark. With translations the reader can switch between
  both, side by side, original only or translation only. Use it for every lyrics page, inside
  `<Page title="<Artist> - <Song Name>">`, and nothing else on the page is needed. Write the words exactly as the song has them.
  `color="#rrggbb"` (the cover's main color) themes the whole page; leave out `apple` and `spotify` buttons unless asked.
  Ghost Bot builds a lyrics page by itself: run `botctl lyrics "<artist> - <song>"` (or `botctl lyrics` for what is
  playing on the PC) and send the path it prints. Only write a Lyrics page by hand when that fails.

Time
- `<DayView start={8} end={20} events={[{ start: 9, end: 10, title, selected?, free? }]} mark?={{ at: 12.5, label: "Now" }} />`
- `<WeekView week="2026-11-16" start={7} end={20} today="2026-11-22" now={12.7} events={[{ date, start, end, title }]} />`
- `<MonthView month="2026-11" today="2026-11-22" events={[{ date: "2026-11-28", title: "Statement" }]} />`

Controls (change the view only)
- `<Segmented options={[{ value, label, count? }]} value onChange />` two to five views, with `useState`.
- `<Select label options value onChange />`, `<Toggle label value onChange />`, `<Input label value onChange type? />`,
  `<Button label variant="primary" onClick />`, `<Checkbox label="Rent paid, as of 1 Nov" value />` (read only).

Custom drawing: when nothing above fits, draw a small `<svg width="100%" viewBox="...">` using `useGrokTheme()`
(`theme.text.primary/secondary/tertiary`, `theme.dataviz.categorical[0..]`, `theme.dataviz.other`, `theme.font.family`).

## Example

```tsx
export default function App() {
  return (
    <Page title="Next card statement estimate" summary="What the next statement will ask you to pay, from this month's purchases and the plans already running. Sample figures.">
      <Section heading="Total">
        <Text>About 1,250, with the laptop on its 6-month plan and the phone plan in its last month.</Text>
        <Metrics metrics={[
          { value: "1,248.40", label: "Estimated total due" },
          { value: "412.15", label: "Normal charges and fees" },
          { value: "836.25", label: "Plans" },
          { value: "28th", label: "Statement date" },
        ]} />
      </Section>
      <Section heading="Plan progress">
        <Bars bars={[
          { label: "Phone plan", value: 12, max: 12, display: "12 / 12", meta: "310.00" },
          { label: "Laptop plan (new)", value: 1, max: 6, display: "1 / 6", meta: "526.25" },
        ]} />
      </Section>
      <Section heading="Normal charges this month">
        <Table columns={["Date", "Merchant", "Amount"]} rows={[["2nd", "Grocery store", "84.30"], ["15th", "Food delivery", "52.90"]]} />
      </Section>
      <Callout tone="warning" lead="Watch">Turn the new order into a plan before the statement date, or the full amount lands on this statement.</Callout>
    </Page>
  );
}
```
