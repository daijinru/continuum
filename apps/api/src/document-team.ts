import { Problem, type Store } from "./db.ts";
import { botFolders, canUseProject } from "./bot-folders.ts";
import { say } from "./language.ts";
import { requestedOutputs } from "./delivery-checks.ts";
import { execMeter } from "./usage.ts";
import type { Interpret } from "./main-model.ts";

const unavailable = () =>
  new Problem(
    say("Choose at least two available Bots with access to the same project."),
    409,
  );
export async function planDocuments(
  db: Store,
  route: Interpret,
  caption: string,
  ids: string[],
  project?: string,
  sharedTaskFolder = false,
) {
  // Sending the file or its name to the intent model is unnecessary. Only
  // members whose IDs were visible when opting in can receive the packet.
  const roster = () =>
    db
      .all(
        `SELECT b.id,b.name,b.role,b.revision,coalesce(c.revision,0) access
   FROM custom_bots b JOIN routing_bots a ON a.bot_id=b.id
   LEFT JOIN bot_capabilities c ON c.bot_id=b.id
   WHERE b.id IN (SELECT value FROM json_each(?)) ORDER BY b.id`,
        JSON.stringify(ids),
      )
      .filter((bot) => !sharedTaskFolder || !botFolders(db, bot.id).length)
      .filter((bot) => !project || canUseProject(db, bot.id, project));
  const candidates = roster();
  if (candidates.length < 2) throw unavailable();
  const actions = await route(
    {
      text: caption,
      allowTeam: true,
      documentTeam: true,
      bots: candidates.map(({ id, name, role }) => ({ id, name, role })),
      goals: [],
      recent: [],
      replyTargets: [],
      localTime: new Date().toString(),
    },
    execMeter(db, null),
  );
  const action = actions.length === 1 ? actions[0] : undefined;
  const team = action?.team;
  if (
    !team?.length ||
    action?.type !== "work" ||
    action.at ||
    action.target ||
    action.botId ||
    action.cadence !== "once" ||
    team.some((step) => !candidates.some((bot) => bot.id === step.botId))
  )
    throw new Problem(
      say("Invalid team plan. Choose distinct Bots and a final step."),
    );
  return () => {
    if (JSON.stringify(roster()) !== JSON.stringify(candidates))
      throw unavailable();
    if (project) db.allowed(project);
    // A planner may mistake a file-writing tool for a coding assignment.
    // Only override that hint for explicit office outputs in fresh folders.
    // Preserve all access flags and all project and mixed-source checks.
    const outputs = requestedOutputs(caption);
    if (
      !project &&
      outputs.length > 0 &&
      outputs.every((path) =>
        /\.(?:csv|tsv|txt|md|markdown|docx|xlsx|pdf)$/i.test(path),
      ) &&
      team.every((step) => !botFolders(db, step.botId).length)
    )
      return team.map((step) => ({ ...step, development: false }));
    return team;
  };
}
