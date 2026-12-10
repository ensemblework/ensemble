---
name: travel
description: Use when your owner asks about flights for a route and a day, look only: fares, the cheapest or earliest flight, airlines, departure and arrival times.
license: FSL-1.1-MIT
metadata:
  priority: p1
  audience: node
  keywords: flight, flights, fare, fares, airfare, airfares, airline, airlines, one-way, one way, round trip, return flight, economy class, business class, departure, arrival, nonstop, non-stop, layover, airport, plane tickets, google flights, ixigo, skyscanner, kayak, makemytrip, cleartrip
  tools: browser_flights
  source: Ensemble.
---
- One call: browser_flights with from and to (airport codes or cities) and the day as YYYY-MM-DD (work out "next Friday" from today's date first); adults and cabin when asked. Never browser_shop for flights.
- Reply with the options asked for, cheapest first: airline and flight number, departure and arrival times, stops, the price with its currency, and the site each came from with its link. Never compare fares in two currencies.
- A site browser_flights skipped (a captcha, a sign-in wall, an error page, another route or day) gave nothing: never a fare, a link or a picture from it. If every site was skipped, say so plainly; never give a fare from memory.
- Look only: never book, sign in, or enter names, contacts or payment details; the browser refuses "Book", "Continue to payment" and fare locks. If your owner wants to book, give them the site's link.
