---
title: A tablet won't connect
summary: Get a phone or tablet onto the band screens.
words: band screen ipad phone wifi network qr code not working loading firewall guest connection problem
devices: [computer]
covers:
  - src/components/band/BandScreensButton.tsx
  - src-tauri/src/band.rs
---

1. Check that the tablet and the slides computer are on the same Wi-Fi. Mobile data won't do.
2. Check it isn't the guest Wi-Fi. Guest networks often stop devices from reaching each other.
3. On the slides computer, open "⋯", then **Band screens…**, and scan the code again.
4. If the panel offers to try another network address, press that and scan again.

:::details[Our Wi-Fi keeps devices apart]
A small router just for the band fixes it. It doesn't need internet. If you're in an organization, a [band link](band-and-leader-screens.md) works on any connection.
:::

:::details[Technical details]
Devices open `http://` followed by the slides computer's address and port 7777. If something else is using that port, the app picks another and shows it in the panel. "Client isolation" or "AP isolation" on the Wi-Fi blocks this.
:::
