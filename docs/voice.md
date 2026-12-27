Put your business number on Glove and every call to it rings your own phones, whether the caller is a customer or a stranger. A call nobody takes waits on **Today** until somebody has called back.

A person answers every call. Glove has no assistant that talks to callers, no voicemail and no recording, and it texts nobody by itself.

This has been tested with a stand-in for Twilio, never with a real provider or a real call. Try it with a number you can spare before you move your main number.

## What you need

- **Glove [hosted online](https://run-glove.com/docs/hosting).** A Glove on your own computer cannot be reached by a call.
- **Your own Twilio account with one phone number that takes voice calls.** Upgrade the account from its trial: a trial account plays callers a notice and rings only phones you have verified at Twilio.
- **One to six phones to ring**, mobiles or landlines.

A company has one number for calls, and it serves every branch.

## Set it up

Only the owner, signed in and without a branch limit, can do this. Open Manage → **Calls** and work down the page. **Is everything ready?** on that page says what is still missing.

1. **Connect the number.** Enter the Account SID, the Auth Token (both are on the first page of the Twilio console) and the number. If Glove already sends your texts through Twilio, calls use that number and you can skip this. Calls need no text registration. The token is never shown again.
2. **Choose the phones.** A number without a country code is taken to be in the same country as your business number; one abroad needs its plus sign and code. So does a local number with fewer than nine digits, as in Denmark or Norway: write +45 or +47 in front of it. They ring in your order, 20 seconds each, or all together for 30 seconds. Glove refuses emergency, short and service numbers, and the premium-rate ranges it knows. It does not know them all, so check a foreign number yourself.
3. **Leave the press-1 question on.** Whoever picks up hears "A call for" and your business name, and presses 1 to take the call. Without it, a mobile's own voicemail can take a call that nobody hears.
4. **Set your hours**, in your business's time zone. With no hours, the phones ring at any time. Outside your hours you choose: callers hear that you are closed, the same phones ring, or one other phone rings. That on-call phone stays saved when you choose something else for a while.
5. **Tick your approval of the phones named there**, and choose **Save and start ringing**.
6. **Tell Twilio where to send calls.** Copy the address Glove shows. In Twilio, open Phone Numbers → Manage → Active numbers → your number. Under Voice, "A call comes in", choose Webhook, paste the address, choose HTTP POST and save.
7. **Press "Check the setup".** Glove reads the number's settings at Twilio, changes nothing there, and names anything that is still wrong. It does the same whenever you open the page.
8. **Decide what happens while Glove cannot be reached.** In Twilio, "Primary handler fails" stands just below "A call comes in". Set something there that does not depend on Glove, such as a TwiML Bin: a short text Twilio keeps, which rings one of your phones. The Calls page has the text to copy, for the on-call phone if one rings outside your hours, else for the first phone on your list. An address of Glove itself is no help there, and the check says so. Choose a phone somebody carries at every hour. Change it at Twilio too when you change your phones. Glove never learns of those calls, so the phone's own list of calls is the only record. Without it, callers hear an error.

Your own agent can suggest the hours, the order and the limits. Nothing changes until you save, and it can never choose the phones, the number or the key.

## Try it

Call the number from a phone that is not on your list. Take the call once. Then call again and let it ring out: it should appear under **Missed calls** on **Today** within about half a minute. Press **Called back** when you have dealt with it.

## Then bring your main number

There are two ways, and both are arranged outside Glove:

- **Forward it.** Ask your phone company to forward your main number to the Twilio number.
- **Move it.** Ask Twilio to take the number over from your phone company. Keep the old service until the move is finished, then connect the moved number in Glove. Connecting another number turns the ringing off, so tick your approval and save your phones again straight away, and paste the address for the new number at Twilio.

Two things to check if you forward:

- **No phone on your list may forward to the business number, and your forwarded main line must not be on the list.** Such a call would come straight back, and that phone never rings. Glove gives the call a busy tone when it can tell. When it cannot, your limit on calls at once ends the circle.
- **Look at the number on the first forwarded call.** It should be the caller's. Some phone companies pass on your main number instead, sometimes only for some calls, and then the desk cannot tell who rang. Ask them to pass on the caller's number.

Save your main number as **Phone** under Manage → Team and settings → **Business**. When a call then shows that number, Glove lists it as "Came through your main number", each call on its own line. Without it, Glove takes all those callers for one: when one of them gets through, the others leave the list, and they share the limits for one number.

## What a caller hears

| When | The caller hears | On the desk |
| --- | --- | --- |
| Somebody takes the call | The person | Nothing to do |
| Nobody takes it | "Sorry, nobody at (your business) can take your call right now, but we have noted that you rang." | Waits |
| A phone picks up, but nobody presses 1 | The same "Sorry" sentence, after the other phones have had their turn | Waits, as "Picked up, perhaps by a voicemail, but nobody pressed 1" |
| They hang up first | | Waits |
| Outside your hours, if you chose the closed message | "(Your business) is closed right now, but we have noted that you rang." | Waits |
| Too many calls at once, or in 24 hours | A busy tone | Waits |
| You blocked the number | A busy tone | Not listed |
| Ringing is off | The call ends at once | **Not listed** |
| Glove cannot be reached | An error, or whatever you set at Twilio for this | **Not listed** |

When Glove does not know the caller's number, because it is withheld or your phone company passed on your main number, both sentences end differently: "We cannot see your number, so please call us again." Nobody can call that person back.

Your phones show the business number, not the caller's. The caller's number is in Glove.

The limits protect you from a flood of calls and its cost. They start at 5 calls at once, 60 minutes a call and 100 calls in 24 hours, and you can change them. A call that reaches its minutes ends. Calls that only heard that you are closed are counted apart, so a busy night leaves the day free. One number can use at most a quarter of the day's calls, or ten if that is more. Callers who hear a busy tone are listed, up to 200 calls a day and 10 from one number. Callers who withhold their number count together as one.

If the owner who saved the phones loses that role, no phone rings: callers hear the "Sorry" sentence and wait on the desk until an owner saves the phones again.

## Deal with missed calls

Unless somebody turns on the alert below, Glove tells nobody at the moment a call is missed. A call at night waits until somebody opens Glove, so look at Today first thing in the morning.

The owner, dispatchers and the office see **Missed calls** on **Today**, longest waiting first. One caller is one line, however often they rang. If they get through later, the line goes away. On a number that several of your customers share, each call is its own line and stays until you deal with it: somebody else may have got through. The line then says so. That holds for calls that came while the number was shared, also after you have corrected a customer's phone.

Tap the number to call back from your own phone. Then:

- **Called back** closes the line.
- **Note** keeps what you learned, for whoever picks it up next.
- **Link to customer** says who rang. Glove does this itself only when exactly one customer has that number. When several share it, when it is saved for one of a customer's contacts, or when a customer's number has no area code, you choose. If they ring again while the line waits, the new call is linked the same way, except on a shared number.
- **New customer** adds the caller. A stranger never becomes a customer just by calling.
- **New job** makes a service call for the linked customer, named after your latest note unless you change it, and closes the line. The customer reads that name on the invoice and it cannot be changed later, so write the work there and nothing meant for your own people.
- **Close** is for a call that needs no call back, or an unwanted one. **Block this number** is there too, and only a person without a branch limit can do it. The owner sees **Blocked numbers** on the Calls page and can let one ring again.

Closed calls stay for seven days under **Dealt with this week**. **Put back** makes one wait again, unless the caller has got through since. It does not unblock a number.

A caller who withheld their number is listed without one. Nobody can ring them back, so unless you know who it was you can only close the line. Somebody limited to a branch sees a call only once it is linked to a customer or job of that branch, so a person without that limit has to look after strangers' calls.

Calls missed before you updated to 0.1.16 are not on this list. They are in the customer's conversation, for the owner.

The owner can also answer a customer's missed call with one booking text, if that customer agreed to such texts. A text may not arrive, so the line stays, marked "booking text asked for", until somebody closes it. There is no button for it; the [command API](https://github.com/just-every/run-glove/blob/main/API.md) has the details.

## Be told when a call is missed

Whoever sees the missed calls can have a phone or computer tell them of each new one. It starts off.

1. The owner opens Manage → **Team** and chooses **Turn on phone notifications**, once for the company.
2. Each person opens **Today** on the device that should tell them, opens **Missed-call alerts** and chooses **Turn on for this device**. On an iPhone, first add Glove to the Home Screen and open it from there.

The device then shows "A call was missed. Open to see who to call back." It never says who rang or when, because a locked screen can be read by anybody. Tap it to open the list on **Today**. A newer alert takes the place of the one before it.

- Each missed call alerts once. When Twilio never reports how a call ended, the alert comes about a quarter of an hour later.
- Alerts come at every hour, also when you are closed. Use your device's own quiet hours if you do not want them at night.
- Somebody limited to a branch is told only of calls on their own list, so not of a stranger's.
- Alerts stop when you turn them off, sign out or your sign-in ends, when your role changes, and when your role can no longer deal with missed calls. Turn them on again after you sign in or get that access back.
- An alert is a help, not a promise. Glove hands it to the phone maker's service once and cannot see whether it arrived. The call waits on **Today** either way.

Technicians' notices about their visits are separate and do not change.

## See who took a call

The owner sees **Calls taken this week** on the Calls page: who rang, how long they talked, whose phone it was, and the jobs made for them since. Calls you still have to ask about stand first: those of callers without a job since. When several customers have the number, a job for one of them says nothing about the others, so the call stays there until each has one, and the line names whose job it was. A phone that is one technician's own shows their name; any other shows its number. Glove does not hear what was said. Where nothing has come of a call, ask whoever took it what they promised; the owner's Today says how many such calls there are this week. You cannot tick one off: it leaves the list after seven days. Without the press-1 question it may have been that mobile's voicemail.

Calls taken before this list existed say only "one of your phones".

## What Twilio charges for

Twilio bills your account, not Glove. Expect to pay for the number each month, for the minutes of each incoming call, and for the minutes of the second call that Twilio makes to your phone. When several phones pick up and wait for the 1, each may count. A busy tone should cost nothing. Twilio's price list has the amounts.

## Pause and Stop

**Pause** and **Stop** hold what agents do. They do not silence your phone. To stop the ringing, choose **Turn ringing off** on the Calls page; see [Go back](#go-back) first.

## Privacy, export and backup

- **Erasing a customer** also erases their calls, including calls from their number that nobody linked to them. If another customer has the same number, those unlinked calls stay, because they may be the other's. To erase a stranger who rang, add them as a customer first, then erase that customer.
- **The owner's business export** holds the calls. The Auth Token is in no export and no backup.
- **After you restore a backup**, enter the Auth Token again: under **Calls**, or under **Customer texts** if calls use your texts' number. Glove takes no calls until you do. The phones, hours and limits are kept, and if Glove's web address is the same, nothing changes at Twilio. If it is a new address, paste it at Twilio.

[Data that leaves Glove](/docs/data-flows) says what Twilio receives.

## Go back

Point the number somewhere else first: end the forwarding at your phone company, or change "A call comes in" at Twilio. Then turn ringing off in Glove. In the other order, callers are cut off and not listed until the number points elsewhere.
