// The daily reminder: one local notification a day at 19:00, on while Settings says so.
// Local only (no push server); Android 13+ asks for the permission the first time.
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

const CHANNEL = "reminders";
const ID = "paperwheels.daily";

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

/** Turns the reminder on; false when the person said no to notifications. */
export async function remindDaily() {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(CHANNEL, { name: "Daily reminder", importance: Notifications.AndroidImportance.DEFAULT });
  }
  let { granted } = await Notifications.getPermissionsAsync();
  if (!granted) ({ granted } = await Notifications.requestPermissionsAsync());
  if (!granted) return false;
  await Notifications.cancelScheduledNotificationAsync(ID).catch(() => {});
  await Notifications.scheduleNotificationAsync({
    identifier: ID,
    content: { title: "PaperWheels", body: "The track is open. One lap before the day ends?" },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour: 19, minute: 0, channelId: CHANNEL },
  });
  return true;
}

export const stopReminder = () => Notifications.cancelScheduledNotificationAsync(ID).catch(() => {});
