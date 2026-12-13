export interface DiagramTemplate {
  id: string;
  name: string;
  blurb: string;
  source: string;
}

/** Small, valid starters. The person edits the text; nothing here is a real system. */
export const DIAGRAM_TEMPLATES: DiagramTemplate[] = [
  {
    id: "flowchart",
    name: "Flowchart",
    blurb: "A few steps and one question",
    source: `title Flow
direction down

node start "Start" shape circle
node step "Do the work" shape rectangle
node ask "Is it done?" shape diamond
node fix "Fix what is missing" shape rectangle
node done "Finish" shape circle

edge start > step
edge step > ask
edge ask > done : "yes"
edge ask > fix : "no"
edge fix > step
`,
  },
  {
    id: "architecture",
    name: "Architecture",
    blurb: "An app, a service, and a store",
    source: `type architecture
title Architecture
direction right
curve elbow

node app "App" shape rounded
node api "Service" shape server focal
node db "Database" shape cylinder
node pay "Payments" shape cloud external

edge app > api
edge api > db
edge api --> pay : "charge"
`,
  },
  {
    id: "current-state",
    name: "Current state",
    blurb: "Systems by team today, and where it hurts",
    source: `type current-state
title How orders work today
curve elbow

group sales "Sales" {
  node crm "CRM" shape server
}
group ops "Operations" {
  node sheet "Order sheet" shape document flag "Retyped by hand"
}
group finance "Finance" {
  node ledger "Ledger" shape cylinder
}

edge crm > sheet : "CSV export"
edge sheet > ledger : "email"
footer "Orders take two days to reach the ledger"
`,
  },
  {
    id: "journey",
    name: "User journey",
    blurb: "What a person does, in order",
    source: `title User journey
direction right

node arrive "Arrives" shape actor
node look "Looks around" shape rounded
node choose "Chooses" shape rectangle
node leave "Leaves" shape actor

edge arrive > look
edge look > choose
edge choose > leave
`,
  },
  {
    id: "decision",
    name: "Decision tree",
    blurb: "One question, two outcomes",
    source: `title Decision
direction down

node ask "Which way?" shape diamond
node left "Path A" shape rectangle
node right "Path B" shape rectangle

edge ask > left : "A"
edge ask > right : "B"
`,
  },
  {
    id: "timeline",
    name: "Timeline",
    blurb: "A process from first to last",
    source: `title Process
direction right

node first "First" shape circle
node middle "Middle" shape rectangle
node last "Last" shape circle

edge first > middle
edge middle > last
`,
  },
  {
    id: "org",
    name: "Org chart",
    blurb: "Who reports to whom",
    source: `title Org chart
direction down

node lead "Lead" shape actor
node one "Teammate" shape actor
node two "Teammate" shape actor

edge lead > one
edge lead > two
`,
  },
  {
    id: "mindmap",
    name: "Mind map",
    blurb: "One topic and its branches",
    source: `title Mind map
direction right

node topic "Topic" shape ellipse
node a "Branch" shape rectangle
node b "Branch" shape rectangle
node c "Branch" shape rectangle

edge topic > a
edge topic > b
edge topic > c
`,
  },
  {
    id: "network",
    name: "Network",
    blurb: "Places that connect",
    source: `title Network
direction right
curve curved

node home "Home" shape server
node office "Office" shape server
node cloud "Outside" shape cloud

edge home > office
edge office > cloud
edge home > cloud
`,
  },
  {
    id: "er",
    name: "Data model",
    blurb: "Records and how they point",
    source: `title Data model
direction right

node account "Account" shape rectangle
node invoice "Invoice" shape rectangle
node line "Line" shape rectangle

edge account > invoice : "has"
edge invoice > line : "has"
`,
  },
  {
    id: "sequence",
    name: "Sequence",
    blurb: "Messages between parties",
    source: `type sequence
title Sign in

actor person "Person"
participant app "App"
participant api "Auth service" focal

edge person > app : "signs in"
edge app > api : "check password"
alt "password matches" {
  edge api --> app : "token"
  edge app --> person : "dashboard"
} else "no match" {
  edge api --> app : "refused"
  edge app --> person : "try again"
}
`,
  },
  {
    id: "gantt",
    name: "Gantt",
    blurb: "Tasks on a timeline, by phase",
    source: `type gantt
title Launch plan

phase "Build" {
  task api "API" start 2026-03-02 weeks 2
  task app "Web app" after api weeks 3 focal
}

phase "Launch" {
  task beta "Beta" after app days 10
  milestone ship "Ship" after beta focal
}
`,
  },
  {
    id: "radar",
    name: "Radar",
    blurb: "Options scored on a few axes",
    source: `type radar
title Vendor comparison

scale 0 10

axis cost "Cost"
axis speed "Speed"
axis support "Support"
axis security "Security"
axis fit "Fit"

series ours "Our plan" 8 6 7 9 5 focal
series them "Competitor" 6 8 5 6 7
`,
  },
  {
    id: "venn",
    name: "Venn",
    blurb: "Where two or three groups overlap",
    source: `type venn
title Where we fit

set eng "Engineering"
set design "Design"
set product "Product"

overlap eng design "Prototypes"
overlap design product "Research"
overlap eng design product "Us" focal
`,
  },
  {
    id: "sankey",
    name: "Sankey",
    blurb: "Amounts flowing from stage to stage",
    source: `type sankey
title Where the budget goes

node budget "Budget"
node eng "Engineering"
node sales "Sales"

flow budget > eng 120
flow budget > sales 60
flow eng > salaries 90 focal
flow eng > tools 30
flow sales > salaries 40
flow sales > ads 20
`,
  },
  {
    id: "state",
    name: "State machine",
    blurb: "States and what moves between them",
    source: `type state
title Order status
direction right

node begin "Start" shape start
node placed "Placed" shape rounded
node paid "Paid" shape rounded
node shipped "Shipped" shape rounded
node done "Done" shape end

edge begin > placed
edge placed > paid : "pay [card ok] / send receipt"
edge placed > placed : "pay [card declined] / retry"
edge paid > shipped : "ship / email tracking"
edge shipped > done : "deliver"
`,
  },
  {
    id: "plan",
    name: "Project plan",
    blurb: "Stages of a piece of work",
    source: `title Project plan
direction right

node draft "Shape it" shape document
node build "Build it" shape rectangle
node check "Check it" shape diamond
node ship "Ship it" shape circle

edge draft > build
edge build > check
edge check > ship : "ready"
`,
  },
];
