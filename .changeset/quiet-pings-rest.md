---
'@theoplayer/react-native-analytics-adobe-edge': patch
---

Fixed an unhandled `TypeError: Cannot read properties of null (reading 'lastPlayhead')` on web, which happened because Alloy's automatic ping kept running on a tracker that was already destroyed, for example when a session was replaced after a long suspension. A failed automatic ping no longer causes an unhandled rejection either.
