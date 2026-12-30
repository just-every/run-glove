// Outlook writes its own time zone names into a calendar feed (TZID=Eastern
// Standard Time). The runtime knows only IANA names, so these are read as the
// zone Windows means by them. A name in neither list leaves the event unread.
const outlook: Record<string, string> = {
  UTC: 'UTC', 'tzone://Microsoft/Utc': 'UTC',
  'Hawaiian Standard Time': 'Pacific/Honolulu', 'Aleutian Standard Time': 'America/Adak', 'Alaskan Standard Time': 'America/Anchorage',
  'Pacific Standard Time': 'America/Los_Angeles', 'US Mountain Standard Time': 'America/Phoenix', 'Mountain Standard Time': 'America/Denver',
  'Central Standard Time': 'America/Chicago', 'Eastern Standard Time': 'America/New_York', 'US Eastern Standard Time': 'America/Indianapolis',
  'British Columbia Standard Time': 'America/Vancouver', 'Yukon Standard Time': 'America/Whitehorse', 'Alberta Standard Time': 'America/Edmonton',
  'Canada Central Standard Time': 'America/Regina', 'Manitoba Standard Time': 'America/Winnipeg', 'Atlantic Standard Time': 'America/Halifax', 'Newfoundland Standard Time': 'America/St_Johns',
  'SA Western Standard Time': 'America/La_Paz', 'Pacific Standard Time (Mexico)': 'America/Tijuana', 'Central Standard Time (Mexico)': 'America/Mexico_City', 'Eastern Standard Time (Mexico)': 'America/Cancun',
  'GMT Standard Time': 'Europe/London', 'W. Europe Standard Time': 'Europe/Berlin', 'Romance Standard Time': 'Europe/Paris', 'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw', 'GTB Standard Time': 'Europe/Bucharest', 'FLE Standard Time': 'Europe/Kiev', 'South Africa Standard Time': 'Africa/Johannesburg',
  'Arabian Standard Time': 'Asia/Dubai', 'India Standard Time': 'Asia/Calcutta', 'Singapore Standard Time': 'Asia/Singapore',
  'W. Australia Standard Time': 'Australia/Perth', 'Cen. Australia Standard Time': 'Australia/Adelaide', 'AUS Central Standard Time': 'Australia/Darwin',
  'E. Australia Standard Time': 'Australia/Brisbane', 'AUS Eastern Standard Time': 'Australia/Sydney', 'Tasmania Standard Time': 'Australia/Hobart', 'New Zealand Standard Time': 'Pacific/Auckland',
}

/** The IANA zone for a feed's TZID. */
export const ianaZone = (tzid: string) => outlook[tzid] ?? tzid
