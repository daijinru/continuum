import { taskFileAccess } from "./bot-capabilities.ts";
import { Problem, type Store } from "./db.ts";
import { botFolders, canUseProject } from "./bot-folders.ts";
import { say } from "./language.ts";
import { deliveryRequests } from "./delivery-checks.ts";
import { execMeter } from "./usage.ts";
import type { Interpret } from "./main-model.ts";

const unavailable = () =>
  new Problem(
    say("Choose at least two available Bots with access to the same project."),
    409,
  );
const fileTeamRequired = () =>
  new Problem(
    say(
      "Choose a Bot that can write files and a different Bot that can open them for review.",
    ),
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
  const { outputs, prose } = deliveryRequests(caption);
  const checkFiles = sharedTaskFolder && outputs.length > 0;
  const roster = () =>
    db
      .all(
        `SELECT b.id,b.name,b.role,b.provider,b.revision,coalesce(c.revision,0) access
   FROM custom_bots b JOIN routing_bots a ON a.bot_id=b.id
   LEFT JOIN bot_capabilities c ON c.bot_id=b.id
   WHERE b.id IN (SELECT value FROM json_each(?)) ORDER BY b.id`,
        JSON.stringify(ids),
      )
      .filter((bot) => !sharedTaskFolder || !botFolders(db, bot.id).length)
      .filter((bot) => !project || canUseProject(db, bot.id, project))
      .map(({ id, name, role, provider, revision, access }) => ({
        id,
        name,
        role,
        provider,
        revision,
        access,
        fileAccess: checkFiles ? taskFileAccess(db, id, provider) : undefined,
      }));
  const candidates = roster();
  if (candidates.length < 2) throw unavailable();
  if (
    checkFiles &&
    (!candidates.some((b) => b.fileAccess === "write") ||
      candidates.filter((b) => b.fileAccess !== "inline").length < 2)
  )
    throw fileTeamRequired();
  const actions = await route(
    {
      text: caption,
      allowTeam: true,
      documentTeam: true,
      bots: candidates.map(({ id, name, role, fileAccess }) => ({
        id,
        name,
        role,
        ...(fileAccess && { fileAccess }),
      })),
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
    if (checkFiles) {
      const rights = new Map(candidates.map((b) => [b.id, b.fileAccess]));
      const author = team.findLastIndex((step) => !step.readOnly);
      // Match acceptTeam's stage boundary. Parallel checks can only inspect
      // the file if their stage starts after the last writer.
      const next = team.findIndex(
        (step, i) => i > author && (!step.parallel || i === team.length - 1),
      );
      if (
        author < 0 ||
        next < 0 ||
        team.some(
          (step) => !step.readOnly && rights.get(step.botId) !== "write",
        ) ||
        !team
          .slice(next)
          .some(
            (step) =>
              step.readOnly &&
              !step.reportOnly &&
              rights.get(step.botId) !== "inline",
          )
      )
        throw fileTeamRequired();
    }
    // A planner may mistake a file-writing tool for a coding assignment.
    // Only override that hint for explicit office outputs in fresh folders.
    // Preserve all access flags and all project and mixed-source checks.
    if (
      !project &&
      // Prose may name only a report from a larger software task.
      !prose &&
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
