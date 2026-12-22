---
'@theoplayer/react-native-analytics-bitmovin': patch
---

Fixed duplicate Bitmovin analytics impressions on iOS when the connector is initialized again for the same player view. The previous handler is now destroyed before its replacement is created.
