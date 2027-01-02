"use strict";

/**
 * Practice exams on the staff site (2027-01-02), /staff#practice.
 *
 * Jeffrey, 2 Jan 2027: "maybe staff can also have a mock exam per department
 * to practice IF they want ?"
 *
 * Nobody is asked to take one and nothing is saved, so HR does not see who
 * practiced. The answer and the reason show right after each question, which
 * means the whole set goes to the browser. So never copy a question of the real
 * exams (collection `exams`) into this file.
 *
 * Each question: [question, [right answer, wrong, wrong, wrong], why].
 * The page mixes the order. `fits` picks a person's own set from the position
 * on the 201.
 */

const SETS = Object.freeze([
  { id: "all", t: "Everyone: using the office portal", fits: null, items: [
    ["You signed in this morning. Tonight the portal asks you to sign in again. Why?", ["A sign-in lasts only 12 hours, for safety", "Your account was deleted from the portal", "Someone else took your name on the list", "The portal is closed until the next day"], "A sign-in lasts 12 hours. After you sign in again you go back to the page you were on."],
    ["What do the numbers on your home page tell you?", ["How many things wait for you in each portal", "How many people are signed in right now", "How many forms you filed since last year", "How many messages the whole office sent"], "The list on top has the ones in your name, with the late ones first."],
    ["How do you put the portal on an Android phone?", ["Open it in Chrome, then choose Add to Home screen", "Download it from Google Play and then install it", "Ask HR to send the program through Messenger", "Copy it from a co-worker's phone by Bluetooth"], "On an iPhone it is the same, but in Safari: press Share, then Add to Home Screen."],
    ["What is a PSRF for?", ["A need of a site, such as materials or fuel", "A need of the office, such as bond paper", "A list of the people who came to work", "A payment that a client still owes to us"], "A site need is a PSRF. An office, yard or motorpool need is an ORF."],
    ["Which form goes from our own warehouse to a site?", ["TF", "DTS", "P.O.", "ORF"], "A DTS is from the supplier straight to the site."],
    ["A choice is missing in a dropdown. What is the best thing to do?", ["Send it with Report a problem or idea", "Pick the nearest choice and say nothing", "Stop the work until somebody notices it", "Write the form on paper and file it later"], "Pick Something is missing in the report. Most lists can be added to without a programmer."],
    ["A file is too big to upload. What usually works?", ["Split the PDF into smaller files", "Press Upload many times quickly", "Rename the file with a short name", "Send it from another person's sign-in"], "Most pages take up to 5 MB for each file. Photos are made smaller by themselves."],
    ["You reported a problem. It is marked fixed, but it still happens. What now?", ["Press It still happens on your report", "Forget it, because it is already closed", "Delete the report and change your PIN", "File the same form twice to be sure"], "Your reports are listed under Report a problem or idea. Say what you see."],
  ] },
  { id: "mc", t: "Material Control and warehouse", fits: "material|warehouse|encoder|tool ?keeper", items: [
    ["A supplier brings a delivery to our warehouse. Who makes the RR?", ["The warehouse, because it counts the delivery", "The supplier's driver, before the truck leaves", "Finance, after the supplier is already paid", "The site engineer who asked for the materials"], "The one who counts makes the RR."],
    ["A site gives back unused cement. Which form brings it back?", ["MTS", "TF", "DTS", "P.R"], "An MTS moves stock between company places, or back from a site."],
    ["Where do you type an item's name to see every place that holds it?", ["Find an item or form", "Report a problem or idea", "People and signatures", "Documents register"], "It shows each place with its quantity."],
    ["You ordered 200 bags and 180 arrived in good condition. What do you receive?", ["180, and the missing 20 stay open", "200, because the P.O. form says 200", "Nothing, until the 20 bags arrive too", "180, and you change the P.O. to 180"], "Receive only what is there. The missing part stays open, so it is still followed up."],
    ["A delivery is broken inside the box. What helps most when you note it?", ["A photo with the quantity that is damaged", "A promise of the driver to come back soon", "A new box, so that it looks complete again", "A call to the client about the late work"], "A photo and a quantity let Procurement ask the supplier for a replacement."],
    ["You find three bags that nobody recorded. What is the right way?", ["Count, and enter what is really there", "Keep them aside without telling anyone", "Add them to the next TF without a note", "Give them to the next truck that leaves"], "A small difference posts by itself. A bigger one waits for approval."],
    ["Stock on record is 340 pieces. You send 125 and receive 60. How many should be left?", ["275", "215", "405", "525"], "340 − 125 + 60 = 275."],
    ["Which cement bags go out first?", ["The oldest ones that are still good", "The ones nearest to the door today", "The newest ones, because they are clean", "Any bag, because cement never expires"], "First in, first out. Cement loses strength in storage."],
  ] },
  { id: "eng", t: "Engineering and site", fits: "engineer(?!.*safety)|architect|foreman", items: [
    ["You need bolts, a bus fare and diesel for the site. Which three kinds of PSRF lines are these?", ["Material, Others, VRF", "VRF, Material, Others", "Others, VRF, Material", "Material, VRF, Others"], "Material goes into the work, Others is fares and bills, VRF is fuel and vehicles."],
    ["Your item is not on the material list. What do you try first?", ["Search it with another spelling", "Ask for it in a text to the supplier", "Pick an item that looks like it", "File an ORF for the office instead"], "If it is really new, choose None of these, new item."],
    ["A TF reached the site. What do you scan to receive it?", ["The big QR on the TF", "The QR for time in", "The driver's license", "The QR on the tool box"], "Count first, then press Accept all, or correct the short or damaged lines."],
    ["You accepted 50 but only 40 came. What do you do?", ["Tell Material Control at once, with the TF number", "Receive the same TF again with the right number", "Wait for the next count and correct it there", "Change the number on the paper and sign it"], "Do not receive it a second time. That makes it worse."],
    ["Where do you log the subcon's workers who are on site today?", ["In the daily report, under Subcon workers", "In the daily report, under our Manpower", "In the billing, when the work is finished", "In a chat message to the Project Manager"], "Do not count them again under Manpower."],
    ["A column is 0.40 m by 0.40 m and 3 m high. How much concrete is in 10 columns, before wastage?", ["4.80 cubic meters", "0.48 cubic meters", "1.20 cubic meters", "12.00 cubic meters"], "0.40 × 0.40 × 3 = 0.48. Times 10 is 4.80."],
    ["Concrete for a beam is ready, but the rebar was not inspected. What do you do?", ["Wait for the inspection to pass", "Pour now and inspect it tomorrow", "Pour half and keep half for later", "Ask the mixer driver to approve it"], "After the pour nobody can see the rebar any more."],
    ["Why do you take photos before a wall or ceiling is closed?", ["They prove what is inside when it is hidden", "They make the daily report look longer", "They take the place of the inspection", "They are needed to time in the workers"], "They also support the billing and the as-built plans."],
  ] },
  { id: "pm", t: "Project Manager", fits: "project manager", items: [
    ["Two rooms are finished but are on no report. What is the effect?", ["The progress shown is lower than the real one", "The subcon is paid two times for the rooms", "The portal adds them by itself every night", "The client gets a new contract for the rooms"], "Finished work counts only when it is reported and accepted."],
    ["A 30-day activity is 50% done after 20 days. What does this show?", ["It is late, because about 67% should be done", "It is early, because half is a good number", "It is on time, because 10 days are left", "Nothing, until the whole activity is done"], "20 of 30 days is about 67% of the time."],
    ["Rain stops the work for three days. What do you keep?", ["A dated record with photos of each day", "Only the total number of lost days", "A note from memory at the end of the job", "Nothing, because rain is nobody's fault"], "A request for more time needs proof for each day."],
    ["What should each problem on the problems list have?", ["An owner and a date", "A price and a receipt", "A photo of the owner", "A signed contract"], "Without them nobody is sure who acts, and when."],
    ["Materials for next month's work need six weeks to arrive. What do you do?", ["Ask for them now and check the schedule", "Ask for them when the work is starting", "Wait until the site says it has none left", "Move the finish date without telling anyone"], "Order by the date the work needs it, less the time it takes to arrive."],
    ["Two subcons need the same area on the same day. What is best?", ["Agree on the order with both before that day", "Let the one who arrives first take the area", "Send both home until the week is finished", "Ask the client to choose between the two"], "Planning the order keeps both working and safe."],
    ["A project budget line is ₱400,000. ₱310,000 is used and ₱60,000 is ordered. How much is free?", ["₱30,000", "₱90,000", "₱340,000", "₱150,000"], "What is ordered is already promised: 400,000 − 310,000 − 60,000."],
    ["A client gives a verbal instruction to change a finish. What comes first?", ["Get the instruction in writing", "Do the change on the same day", "Tell the subcon to guess the cost", "Remove the finish and then wait"], "Without it we may not be paid for the change."],
  ] },
  { id: "buy", t: "Purchasing and Procurement", fits: "purchas|procure|canvass", items: [
    ["How do you pass a P.O. to Logistics?", ["Tick it on the P.O. list and press Move to Logistics", "Print it and leave it on the table of Logistics", "Send a photo in the group chat and wait for a reply", "Mark it delivered, so that Logistics will see it"], "They see it at once. No paper or message is needed."],
    ["Who marks a P.O. as delivered?", ["Nobody. It changes when the RR is made", "Procurement, when the supplier calls us", "Logistics, when the truck leaves the yard", "Finance, when the check is already signed"], "The RR is the proof that it arrived."],
    ["A P.O. was moved to the wrong desk. What do you press?", ["Back to Procurement", "Issue P.O. form", "Withdraw the canvass", "Report it as delivered"], "Finance or Admin can correct any place with a reason."],
    ["Quote A is ₱95 each with free delivery. Quote B is ₱90 each plus ₱1,500 delivery. You need 200. Which costs less?", ["Quote A, by ₱500", "Quote B, by ₱1,000", "Quote B, by ₱500", "They cost the same"], "A is ₱19,000. B is ₱18,000 + ₱1,500 = ₱19,500."],
    ["A supplier's quotation ended last week. What do you do before you order?", ["Ask for a new quotation or a written extension", "Order, because prices change only once a year", "Change the date on the quotation to this week", "Order less than the quantity that was quoted"], "An old price may no longer be honored."],
    ["What makes three quotations fair to compare?", ["The same item, quantity and specification", "The same color of paper and letterhead", "The same bank used by the three suppliers", "The same salesman for the three suppliers"], "Otherwise a low price may be for a different thing."],
    ["A supplier offers you a phone as a thank-you gift. What is right?", ["Refuse it and declare it to HR", "Accept it if the order is done", "Accept it and share it with others", "Ask for a discount on top of it"], "Gifts from suppliers are not accepted, before or after an order."],
    ["A supplier is often late. Where does this matter?", ["In the next choice of supplier, with the records", "Nowhere, if the price is always the lowest one", "Only if the supplier says sorry for the delay", "Only when the client asks who the supplier is"], "Keep the dates. A cheap item that comes late can cost the site more."],
  ] },
  { id: "ops", t: "Operations", fits: "operation", items: [
    ["Approving a form stamps what on it?", ["Your name and signature", "Only the date and time", "The name of the maker", "The name of the client"], "So approve only what you have read yourself."],
    ["A site keeps asking for urgent items every week. What do you look at?", ["How the site plans its materials", "How fast the trucks are driven", "Who sits nearest to the printer", "Which supplier has the best gift"], "Many urgent requests usually mean late planning."],
    ["A request is right, but its project has no budget line for it. What happens next?", ["The QS decides about the line first", "Operations approves it and tells no one", "It is charged to some other project", "The supplier is asked to wait a year"], "Nothing is approved outside the Budgetary."],
    ["Three desks say that they are waiting for each other. What do you do?", ["Name one owner and one date for the next step", "Ask all three desks to wait another week", "File the same request again from the start", "Close the request and say it was finished"], "A stuck item moves when one person holds it."],
    ["You find that you approved a wrong quantity. Nothing is bought yet. What is best?", ["Tell the next desk at once and correct it", "Wait and see if the supplier notices it", "Ask the site to use the extra quantity", "Delete the emails about the approval"], "Before buying, a correction costs nothing."],
    ["What makes a weekly report useful to the President?", ["What is late, why, and what he must decide", "A long list of everything that went well", "The same words as the report of last week", "Only the photos that look the best"], "Lead with the decision that is needed."],
    ["A crane costs ₱12,000 a day and stands unused for 4 days. What did it cost us?", ["₱48,000", "₱12,000", "₱16,000", "₱3,000"], "12,000 × 4. Return or move idle equipment early."],
    ["A desk's only staff member is on leave next week. What should be ready?", ["A named person who covers the work", "A sign that the desk is now closed", "A rule that no one files any request", "The staff member's PIN for the others"], "Never share a PIN. Give the work to a person who has their own sign-in."],
  ] },
  { id: "fin", t: "Finance", fits: "financ|bookkeep|account|cashier", items: [
    ["Someone asks if a supplier was paid. Where do you look?", ["POF monitor or Trail", "The list of drivers", "The daily site report", "The tool register"], "Type the P.O. form number."],
    ["The box has ₱15,000. You pay ₱3,250 and ₱1,800, and ₱400 change comes back. What is left?", ["₱10,350", "₱9,950", "₱9,550", "₱10,750"], "15,000 − 3,250 − 1,800 + 400 = 10,350."],
    ["How does a person sign for cash without paper?", ["On the tablet, after you press Send to screen", "By a text message sent to the cash desk", "By a call to HR at the end of the day", "On the back of any receipt they have"], "They read the voucher on the tablet and sign there."],
    ["A receipt has no date and the amount is changed by hand. What do you do?", ["Do not accept it, and ask for a proper one", "Accept it if the person looks honest to you", "Write the missing date on it by yourself", "Accept half of the amount and file it"], "A receipt must show the date, the items and a clear amount."],
    ["Two checks are paid for one invoice. What do you check first?", ["If the second is a balance or a double payment", "If the supplier wants to be paid three times", "If the bank likes one check more than two", "If the checks have the same paper color"], "A split payment is fine. A double payment must be recovered."],
    ["A supplier sends new bank details by email before a big payment. What is safest?", ["Call the supplier on the number we have on file", "Reply to the same email and ask if it is true", "Pay it at once so that the supplier is happy", "Send a small amount and wait for the change"], "Changed bank details by email are a common fraud."],
    ["Why does the one who makes a payment not also approve it?", ["So that two people see each payment", "So that the payment takes more time", "So that more vouchers are printed out", "So that the bank is not too busy"], "Two people catch errors that one misses."],
    ["An invoice is ₱56,000 with 12% VAT included. How much is the VAT?", ["₱6,000", "₱6,720", "₱5,600", "₱4,667"], "56,000 ÷ 1.12 = 50,000, so the VAT is 6,000."],
  ] },
  { id: "hr", t: "Human Resources", fits: "\\bhr\\b|human resource", items: [
    ["How does a staff member with a forgotten PIN get back to the staff page?", ["HR prints a new sign-in card for them", "HR reads the old PIN to them on the phone", "HR lends them the PIN of a co-worker", "HR makes a new 201 file for the person"], "Nobody can see an old PIN. A new card replaces it."],
    ["How long is a printed sign-in card good for?", ["30 days, and one time only", "One year, for the whole team", "Forever, until it is torn up", "One hour after it is printed"], "So give it to the person by hand."],
    ["After one year, how many days of Service Incentive Leave does the law give?", ["5", "3", "7", "15"], "Article 95 of the Labor Code: 5 days with pay each year."],
    ["By when must the 13th month pay be given?", ["December 24", "December 31", "January 15", "November 30"], "Presidential Decree 851 and its rules: not later than December 24."],
    ["Someone earned ₱240,000 basic pay in the year. How much is the 13th month pay?", ["₱20,000", "₱24,000", "₱18,462", "₱12,000"], "The total basic pay divided by 12."],
    ["How many days is paternity leave under the law?", ["7", "5", "14", "30"], "Republic Act 8187, for a married father, for the first four deliveries."],
    ["A caller says they are from a bank and asks for an employee's salary. What do you do?", ["Give nothing without the employee's written consent", "Give only the salary and keep the address private", "Give it if the caller knows the employee's birthday", "Ask the caller to guess it and say if it is right"], "Salary is personal information under the Data Privacy Act."],
    ["Two employees tell you different stories about one incident. What do you do first?", ["Write down each side and look for evidence", "Believe the one who is longer in the company", "Punish both of them so that it is equal", "Ask the whole office to vote on who lied"], "Decide only after both sides were heard."],
  ] },
  { id: "log", t: "Logistics", fits: "logistic|dispatch", items: [
    ["How does the driver get the trip?", ["By a link that opens on any phone", "By a printed book that stays in the yard", "By a call to the supplier each morning", "By the portal sign-in of the dispatcher"], "The link needs no sign-in."],
    ["Who records the time of arrival at each stop?", ["The driver, by pressing Arrived", "The site guard, in a logbook only", "Logistics, by guessing the travel time", "The supplier, in the delivery receipt"], "The time is saved when Arrived and Done are pressed."],
    ["A P.O. was given to you, but the items are not ready. What do you do?", ["Keep it open and agree on a date with the supplier", "Send the truck anyway and let the driver wait there", "Mark it as picked up so that the list looks clean", "Cancel the P.O. form without telling Procurement"], "A wasted trip costs fuel and a truck for the day."],
    ["The load is 4 tons and the truck's limit is 3 tons. What is right?", ["Make two trips or use a bigger truck", "Load it all and drive slowly and carefully", "Load it all and travel during the night", "Let the driver decide when it is loaded"], "An overloaded truck is dangerous, and it can be fined."],
    ["Stops are 12 km, 8 km and 15 km apart, and the way back is 20 km. How long is the trip?", ["55 km", "35 km", "40 km", "75 km"], "12 + 8 + 15 + 20 = 55."],
    ["A site is closed when the truck arrives. What do you do with the load?", ["Call the site, and keep the load recorded with you", "Leave it outside the gate and take a quick photo", "Give it to the neighbor and ask for a signature", "Mark it as delivered and come back another day"], "Material without a receiver is easily lost."],
    ["Who signs for a delivery at the site?", ["The person who counted it there", "The driver who brought the load", "The person who is nearest the gate", "The office, before the truck leaves"], "The signature means that it was counted."],
    ["Rain is expected and the truck carries cement. What do you prepare?", ["A cover, and pallets to keep it off the floor", "A longer route, so that the rain can finish", "More bags, because some of them will be wet", "Nothing, because the bags are made of paper"], "Wet cement cannot be used."],
  ] },
  { id: "mp", t: "Motorpool and drivers", fits: "motorpool|driver|mechanic|operator", items: [
    ["Which papers must be in the vehicle on the road?", ["The OR and CR, with the driver's license", "The P.O. form and the canvass of the vehicle", "The payroll and the time record of the driver", "The building permit and the plans of the site"], "Without the registration papers the unit can be stopped."],
    ["Which checks come before you start the engine for the day?", ["Oil, water, brakes, tires and lights", "Radio, seats, mirrors and the horn only", "Only the fuel, because the rest lasts long", "None, if the vehicle was used yesterday"], "A few minutes each morning prevents most breakdowns."],
    ["You are asked to drive, but you took medicine that makes you sleepy. What do you do?", ["Say so, and do not drive", "Drive, but open the windows", "Drive, and drink some coffee", "Drive slowly on small roads"], "Drowsy driving is as dangerous as drunk driving."],
    ["A unit used 45 liters for 315 km. How many km for each liter?", ["7", "6", "9", "14"], "315 ÷ 45 = 7."],
    ["Oil change is every 5,000 km. The last one was at 62,300 km. When is the next?", ["67,300 km", "65,000 km", "62,800 km", "72,300 km"], "62,300 + 5,000. Write it where the driver can see it."],
    ["Fuel use of one truck doubled, but its trips did not. What do you check first?", ["Leaks, the odometer and the fuel receipts", "The color of the truck and its seats", "The names of the sites it went to", "The phone number of the fuel station"], "It can be a defect, a wrong entry or lost fuel."],
    ["Who may drive a company vehicle?", ["A person with the right license who was allowed to", "Anyone who knows how to drive and is not busy", "Any worker, if the distance is less than a km", "Anyone, if the owner of the vehicle is away"], "The license must fit the kind of vehicle."],
    ["There is a minor bump and nobody is hurt. What do you do?", ["Stop, take photos and report it the same day", "Go on, because the damage is very small", "Pay the other driver and tell no one", "Move the trip ticket to another driver"], "Small damage that is not reported becomes a bigger claim."],
  ] },
  { id: "qs", t: "Quantity Surveyor", fits: "quantity survey|\\bqs\\b|estimator", items: [
    ["A floor is 8 m by 5 m. Tiles are 0.60 m by 0.60 m. How many pieces, before wastage?", ["112", "67", "40", "134"], "40 ÷ 0.36 = 111.1, so 112 whole pieces."],
    ["You need 112 tiles and allow 5% for waste. How many do you order?", ["118", "113", "117", "168"], "112 × 1.05 = 117.6. Round up to 118."],
    ["A 10 mm bar weighs about 0.616 kg per meter. How heavy are 50 bars of 6 m?", ["About 185 kg", "About 31 kg", "About 308 kg", "About 370 kg"], "50 × 6 × 0.616 = 184.8."],
    ["What does a quantity raise always need?", ["A reason", "A new project", "A lower price", "A client's gift"], "A big raise also waits for Jeffrey."],
    ["A site asks for a smaller size as a replacement. What do you make sure of?", ["The original line is lowered by what it replaces", "Both lines stay whole, so there is some allowance", "The new item goes on the budget of another project", "The request is approved before anyone checks it"], "If both stay, the same need is budgeted twice."],
    ["What is the best basis for measuring finished work?", ["The approved plan, checked at the site", "The amount that the subcon asks for", "The number of workers seen on site", "The billing of a project that is alike"], "Measure, then compare it with what was billed before."],
    ["A contract is ₱800,000 and 5% retention is held from each billing. A billing is ₱120,000. How much is held?", ["₱6,000", "₱40,000", "₱12,000", "₱5,000"], "5% of the billing: 120,000 × 0.05."],
    ["Why are quantities written with their unit every time?", ["30 bags and 30 kg are very different", "The form looks empty without a unit", "The supplier likes to see long words", "It makes the total amount smaller"], "Many costly mistakes are wrong units."],
  ] },
  { id: "adm", t: "Admin and document control", fits: "admin|document|secretar|clerk|receptionist", items: [
    ["Someone signs for a letter, but the name cannot be read. What do you ask for?", ["The printed name and the date", "The home address of the person", "A second copy of the same letter", "The position of their supervisor"], "You must be able to say later who received it."],
    ["Two versions of one form are on the shared folder. What do you do?", ["Keep the approved one and archive the old one", "Keep both, so that each desk can choose one", "Delete both of them and make a new form", "Print the two and put them on the same file"], "One current version stops people from using the wrong form."],
    ["A paper is scanned, but the edge with the amount is cut. What do you do?", ["Scan it again, before it is filed", "File it, and write the amount in pen", "File it, because the rest is readable", "Throw the paper away after the scan"], "A scan that lacks the amount proves nothing."],
    ["A permit ends on 30 June and renewal takes 45 days. When is the latest good day to start?", ["Mid-May", "30 June", "Mid-June", "1 July"], "45 days before 30 June is 16 May. Earlier is better."],
    ["A caller wants the phone number of an employee. What do you do?", ["Take the caller's details and tell the employee", "Give the number, if the caller is a relative", "Give the number, if the caller is in a hurry", "Give the number of the employee's neighbor"], "Personal numbers are private. Let the employee call back."],
    ["Papers of two projects are mixed in one box. What is the first step?", ["Sort them by project, then by date", "Number them in the order they lie", "Scan the whole box as just one file", "Put the box away and label it Old"], "Then each paper can be filed on its own project."],
    ["A visitor asks to wait inside the filing room. What is right?", ["Bring them to the waiting area", "Allow it, if the visitor is polite", "Allow it, and leave the door open", "Ask them to help arrange the files"], "Contracts and staff papers are kept there."],
    ["A courier brings an envelope marked Confidential for the President. What do you do?", ["Log it and give it unopened to the President", "Open it, to know which desk should answer it", "Leave it on the front desk until someone asks", "Scan the contents and send them to the group"], "Write the date, the sender and who brought it."],
  ] },
  { id: "safe", t: "Safety for everyone", fits: "safety|nurse|first aid|laborer|mason|carpenter|welder|helper|steelman|painter|electrician|plumber", items: [
    ["Which three things does everyone wear on an active site?", ["Hard hat, safety shoes and vest", "Gloves, ear plugs and a face mask", "Cap, rubber slippers and a jacket", "Harness, goggles and a rain coat"], "Other gear depends on the work, such as a harness for work at height."],
    ["What is a near miss?", ["Something that could have hurt someone, but did not", "An injury that needs only one day of rest at home", "A worker who arrives a few minutes after the start", "A tool that is missing at the end of the work day"], "Report it. The next time, somebody may be hurt."],
    ["A ladder has a cracked step. What do you do?", ["Stop using it, and report it", "Use it, but skip that step", "Use it only for light work", "Put tape on it and go on"], "Mark it, so that nobody else uses it."],
    ["How do you lift a heavy box from the floor?", ["Bend the knees, and keep the back straight", "Bend the back, and keep the knees straight", "Pull it up fast with only one of your arms", "Twist your body while you are lifting it up"], "Ask for help if it is too heavy."],
    ["Where do you work safely at a deep excavation?", ["Inside shoring, with a ladder nearby", "Near the edge, where the soil is loose", "Under the bucket, to guide the operator", "Anywhere, if the soil looks dry today"], "Soil can fall without any warning."],
    ["What do you do before you use a grinder?", ["Check the guard and the disc, and wear goggles", "Take off the guard, so that you see the disc", "Wear loose gloves and let the cord get wet", "Test it on the floor beside the other workers"], "A broken disc flies off at high speed."],
    ["A person is being shocked by a live wire. What comes first?", ["Switch off the power", "Pull the person by hand", "Pour water on the wire", "Take a photo of the wire"], "If you touch the person, you are shocked too."],
    ["Why is there a toolbox meeting before work?", ["To talk about the dangers of that day's work", "To count the tools that were lost last month", "To choose who goes home early in the afternoon", "To sign the payroll before the work has begun"], "Ask when something is not clear to you."],
  ] },
]);

function own(position) {
  const p = String(position || "");
  return SETS.filter(function (s) { return s.fits && new RegExp(s.fits, "i").test(p); }).map(function (s) { return s.id; });
}
/* Not recorded anywhere. The person's own department comes first. */
function forStaff(position) {
  const mine = own(position);
  return { own: mine, sets: SETS.map(function (s) { return { id: s.id, t: s.t, items: s.items.map(function (i) { return { q: i[0], right: i[1][0], opts: i[1], why: i[2] }; }) }; }) };
}

module.exports = { SETS, forStaff, own };
