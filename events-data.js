
/* ============================================================================
   CSI Sydney Youth: events-data.js

   THIS IS THE ONLY FILE THE COMMITTEE EDITS. Nothing else needs to change
   when an event is added, moved or cancelled.

   HOW TO ADD AN EVENT
   1. Open the website at   events.html#add   (the page is not linked anywhere).
   2. Fill in the form. It checks your answers and gives you a block of text.
   3. Copy the block.
   4. On GitHub, open this file and click the pencil icon.
   5. Paste the block on a new line just above the closing "];" at the bottom,
      then click "Commit changes". The site updates within a minute or two.

   HOW TO CHANGE OR REMOVE AN EVENT
   - Change: edit the words between the quotation marks.
   - Cancel:  add a line   cancelled: true,   inside that event's braces.
              The calendar then shows it crossed out, so people see it was
              cancelled rather than wonder where it went.
   - Remove:  delete the whole block from "{" to "},".

   RULES (the helper form follows these for you)
   - Dates look like 2027-02-21 (year, month, day).
   - Times use the 24-hour clock in Sydney time: 12:00 is midday, 09:00 is 9 AM.
   - Put text inside straight double quotation marks: "Like this".
   - Do not put a double quotation mark inside the text. Use an apostrophe.
   - Keep the comma after every closing brace "}," and every line inside it.
   - Leave a field as "" (two quotation marks) if you do not have that detail.
   - "id" must be different for every event. The form creates one for you.
   - Never write whether an event is past or upcoming. The site works that out
     from today's date in Sydney.

   NOTE ON YOUTH CONNECT
   Youth Connect usually runs on the third Sunday, after the service, and
   usually takes a break in December and January. The site already knows this
   and shows the expected dates as "date to be confirmed". An event added here
   becomes confirmed and replaces the expected one for that day.

   IF SOMETHING GOES WRONG
   A mistake here never breaks the website. The Events page shows a short
   message that names the problem, and the rest of the site carries on.
   ========================================================================== */

window.CSI_EVENTS = [

  {
    id: "2026-10-18-youth-connect",
    title: "Youth Connect: Daniel",
    date: "2026-10-18",
    start: "12:00",
    end: "",
    venue: "Bungarribee Park",
    address: "Blacktown",
    note: "",
    link: ""
  },

  {
    id: "2026-11-15-youth-connect",
    title: "Youth Connect: Daniel (Part 2)",
    date: "2026-11-15",
    start: "12:00",
    end: "",
    venue: "Bungarribee Park",
    address: "Blacktown",
    note: "",
    link: ""
  },

  /* Paste new events below this line, above the closing bracket. */

];
