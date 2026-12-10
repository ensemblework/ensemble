---
name: shopping
description: Use when your owner asks about prices, costs, deals or where to buy something, or wants a product compared across stores.
license: FSL-1.1-MIT
metadata:
  priority: p1
  audience: node
  keywords: price, prices, flipkart, croma, pricing, priced, cost, costs, how much, going rate, cheap, cheapest, cheaper, deal, deals, discount, discounts, on sale, for sale, buy, buying, purchase, shop, shopping, in stock, out of stock, msrp, retailer, retailers, store, stores, amazon, walmart, target, best buy, costco
  tools: browser_shop
  source: Ensemble Node's shopping skill.
---
- One call: browser_shop with the product (query), the stores your owner named (else leave stores out: Amazon, Walmart, Target, Best Buy, Costco; with location India, Amazon.in, Flipkart, Croma) and the location (a US state is enough; the tool picks a ZIP there).
- Reply with a Markdown table: Store | Product | Price | Availability/delivery | Link. Then one line on the best deal.
- Each offer says if it is the product (best match, close, not it) and why; a model number settles the model, so trust a match. A store where none could be confirmed: say so.
- Stock as browser_shop says it: "Stock depends on your pincode"; "listed, no out-of-stock mark" goes in the table as listed.
- Say which stores blocked automated browsing or showed a human check. Offer to open the check for your owner only if they want that store.
- A store browser_shop could not read: one search for the product there (your own web search, or hub_web_search when listed), then browser_extract on its product page (url). Never retry a page that blocked you.
- Never invent a price: write “not shown” when a store gave none.
- The stores' screenshots come with your reply by themselves.
- Never add to a cart, buy, book or subscribe: the browser refuses those clicks. If your owner wants it, give them the tab with live_view and let them do it.
- On a page with many products, browser_find with the product's words or the currency sign gives the prices and their rows without the whole page.
