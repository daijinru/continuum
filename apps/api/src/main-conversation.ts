import { imageRevisionView } from "./document-revision.ts";
import { imageReviewSteps, checkRecipients, imageTeamInput, sameRecipients, storeRecipients, imageTeamChanged } from "./image-team.ts";
import { supplementView } from "./document-supplements.ts";
import {planDocuments} from "./document-team.ts";
import { checkDelivery, requestedOutputs } from "./delivery-checks.ts";
import { pinnedReview, hasReview, reviewRequired, verifyReview } from "./pinned-review.ts";
import { projectFileRouting, officeRequest, documentPair } from "./project-file-routing.ts";
import { documentsInput, packet, storeDocuments } from "./assignment-documents.ts";
import { recoveryView } from "./check-retries.ts";
import { basename } from "node:path";
import { teamEditProgress } from "./work-products.ts";
import { acceptTeam, queuePlan, botPlan, commissionPlan, pendingPlan, botTasks, teamQuestion, answerTeamQuestion } from "./bot-tasks.ts";
import {recentEvents} from "./bot-connectors.ts";
import { skillInstructions } from "./bot-capabilities.ts";
import { mainBot } from "./main-bot.ts";
import { botFolders, canUseProject, checkDestination } from "./bot-folders.ts";
import { mentionedBot, routingBots } from "./bots.ts";
import { recordProjectMatch, type ProjectMatch } from "./project-memory-uses.ts";
import { declaredAssignmentProject, projectSourceForAction, readsLocalRecords, requestsNextRecordBatch } from "./assignment-source.ts";
import { connectorMessage } from "./connectors/conversation.ts";
import { directStatus, statusTargets } from "./progress-request.ts";
import { routingCatalog, routingProjects, resolveCatalogTarget, directedActions, matchingGoalNames } from "./routing-catalog.ts";
import { describesSelectedRun, directRestore, explicitResumeScope, isLifecycleOperation, namedLifecycleRequest, requestedControl, selectedAssignmentName } from "./assignment-controls.ts";
import { decideMemory, directMemoryChange, finishMemoryProject, linkedMemoryRequest, memoryCommand, memoryProjectAnswer, pendingMemoryProject, proposeMemory, scopedProjectChange } from "./memory-requests.ts";
import { genericProjectLabel, mentions, memorySubject, matchingMemories, rememberedFolder, rememberAssignmentNotes } from "./chat-memory.ts";
import { accountLogCues, withAccountLogProjects, investigationCues, investigationProjects, investigationScope } from "./investigation-scope.ts";
import { correctedProject, correctionProjectName, couldAskForWorkingProject, declinesProjectLearning, observeProjectChoice, projectReplyChoice, requiresApprovalToStart, startsSeparateAssignment } from "./project-choices.ts";
import { language, say } from "./language.ts";
import { directWebsiteReport } from "./website-report.ts";
import { attachImages } from "./chat-images.ts";
import { linkMaterialAssignment, pendingMaterial } from "./prestart-material.ts";
import { mayRequestProjectDefault } from "../../../packages/contracts/src/chat-project.ts";
import { maxImages } from "../../../packages/contracts/src/chat-images.ts";
import { z } from "zod";
import { maxQuotedText, post, replyAncestors } from "./main-messages.ts";
import { pendingDirectory, releaseDirectory } from "./directory-recovery.ts";
import { followupFor, waitingFor, answerFollowup, askRemaining, askFollowupClarification, resolveFollowupClarification } from "./followups.ts";
import { execMeter } from "./usage.ts";
import {
  DirectoryUnavailable,
  now,
  uid,
  Problem,
  type Row,
  type Store,
} from "./db.ts";
import type { Service } from "./service.ts";
import {
  action,
  equivalentInvestigationCue,
  assessGroupHelp,
  interpret,
  interpretBatchRepeat,
  namedControl,
  interpretMemory,
  interpretProjectMemoryReply,
  interpretProjectIntake,
  interpretIntakeMaterial,
  mentionsMaterialHandoff,
  interpretMaterialTiming,
  type IntakeMaterialReading,
  type Intent,
  type Interpret,
} from "./main-model.ts";
import { redact } from "../../../packages/agent-core/src/index.ts";
export { post } from "./main-messages.ts";

const acceptedBrief = z.object({
  request: z.string().max(4000),
  clarification: z.string().max(4000).optional(),
});
type AcceptedBrief = z.infer<typeof acceptedBrief>;

// Store execution inputs only. Earlier project cards also contain transient
// routing hints, which must be ignored when the user eventually answers.
const pendingProjectAssignment = action.pick({
  target: true, text: true, at: true, cadence: true, dailyTimes: true, notify: true,
  botId:true, team:true, project: true, assignmentName: true, workload: true, subject: true, activity: true, investigation: true,
}).extend({
  type: z.enum(["work", "reminder", "trending"]),
  clause: z.string().optional(),
  brief: acceptedBrief.optional(),
}).strip();

export const sendInput = z
  .object({
    key: z.string().uuid(),
    text: z.string().trim().max(4000),
    documents: documentsInput.optional(),
    sharedTaskFolder: z.literal(true).optional(),
    documentTeam: z.array(z.string().uuid()).min(2).max(128).refine(ids=>new Set(ids).size===ids.length).optional(),
    images: z.array(z.string().uuid()).min(1).max(maxImages).optional(),
    imageTeam: imageTeamInput.optional(),
    imageReviewFolder: z.literal(true).optional(),
    replyTo: z.string().uuid().optional(),
    answerRun: z.string().uuid().optional(),
    focus: z.string().uuid().optional(),
    workspaceId: z.string().uuid().optional(),
    teamProjectOnly: z.literal(true).optional(),
  })
  .strict().refine(input => !input.documents || (input.text && !input.teamProjectOnly))
  .refine(input=>!input.imageReviewFolder || (input.imageTeam && !input.workspaceId && !input.sharedTaskFolder))
  .refine(input=>!input.imageTeam || (input.images && !input.replyTo && !input.focus && input.text.startsWith("@")))
  .refine(input=>!input.answerRun || (input.text && input.replyTo && !input.focus && !input.workspaceId && !input.images && !input.documents))
  .refine(input=>!input.sharedTaskFolder || (input.documents && !input.images && !input.focus && !input.replyTo &&
    !input.workspaceId && (input.documentTeam || (input.text.startsWith("@") && /\n(?:\+|->|→)[ \t]+@/u.test(input.text)))))
  .refine(input=>!input.documentTeam || (input.documents && !input.images && !input.focus && !input.replyTo && !input.text.startsWith("@")))
  .refine(input => !input.teamProjectOnly ||
    (input.workspaceId && !input.replyTo && !input.focus && !input.images?.length && !input.text.startsWith("@")))
  .refine(input => !!input.text || !!input.images?.length || !!(input.workspaceId && (input.replyTo || input.focus)), "请填写消息或粘贴图片");
export const projectDecision = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("select"),
      workspaceId: z.string().uuid(),
      enable: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("authorize"),
      name: z.string().trim().min(1).max(160).optional(),
      path: z.string().trim().min(1).max(4000),
    })
    .strict(),
  z.object({ kind: z.literal("cancel") }).strict(),
  z.object({ kind: z.literal("independent") }).strict(),
]);
type ProjectDecision = z.infer<typeof projectDecision>;
type Send = z.infer<typeof sendInput>;
function writtenProjectDecision(text: string, projects: Row[]): {decision: ProjectDecision; once?: boolean} | undefined {
  const choice = projectReplyChoice(text, projects);
  if (choice) return {decision: {kind: "select", workspaceId: choice.project.id}, once: choice.once};
  const command = text.trim().replace(/[。.!！]$/u, "");
  if (/^(?:独立执行|作为独立委托处理|use a separate workspace)$/iu.test(command)) return {decision: {kind: "independent"}};
  if (/^(?:取消这项委托|取消|cancel(?: this assignment)?)$/iu.test(command)) return {decision: {kind: "cancel"}};
}
function saveProjectQuestion(db: Store, card: string, request: string, intent: Intent, brief: AcceptedBrief | undefined, askedAt: string) {
  db.run("INSERT INTO main_project_questions(message_id,request_id,intent,asked_at) VALUES(?,?,?,?)",
    card, request, JSON.stringify(pendingProjectAssignment.parse({...intent, brief})), askedAt);
}
export const stamp = (date: string) =>
  new Date(date).toLocaleString(language(), {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
const missingReply = () => say("I couldn't recover a reply. Please send your last message again.");
function readableMessage(role: string, kind: string, body: string) {
  return role === "assistant" && (kind === "ack" || kind === "question") && !body.trim() ? missingReply() : body;
}
export function timeline(db: Store, before = Number.MAX_SAFE_INTEGER, changed?: string[]): Row[] {
  return db
    .all(
      `WITH notices AS (
        SELECT m.seq,i.goal_id,i.status FROM inbox_items i
        JOIN main_messages m ON m.origin='inbox:'||i.id WHERE i.kind='approval'
      ), groups AS (
        SELECT goal_id,max(seq) latest,count(*) total,
          sum(status IN ('pending','deferred')) pending,
          min(CASE WHEN status IN ('pending','deferred') THEN seq END) first_pending
        FROM notices GROUP BY goal_id
      )
      SELECT m.*, (SELECT p.name FROM agent_runs r JOIN bot_profiles p ON p.goal_id=r.goal_id WHERE m.origin='run:'||r.id AND r.id=substr(m.origin,5)) botName, picked.name projectName, a.goal_id approvalGoal,a.total approvalTotal,a.pending approvalPending,
      CASE WHEN m.kind='ack' AND m.origin GLOB 'ack:*' THEN (
        SELECT ref.goal_id FROM main_refs ref WHERE ref.message_id=m.id
          AND EXISTS(SELECT 1 FROM bot_tasks t WHERE t.root=ref.goal_id)
          AND m.id=(SELECT first.id FROM main_messages first JOIN main_refs r ON r.message_id=first.id
            WHERE r.goal_id=ref.goal_id AND first.kind='ack' ORDER BY first.seq LIMIT 1)
      ) END teamRoot,
      CASE WHEN m.kind='result' AND m.origin GLOB 'plan:*' THEN
        (SELECT p.name FROM bot_team_briefs b JOIN bot_profiles p ON p.goal_id=b.root
         WHERE b.root=substr(m.origin,6)) END teamReporter,
      CASE WHEN original.id IS NOT NULL THEN json_object(
        'type','message','id',original.id,'role',original.role,'kind',original.kind,'created',original.created,
        'text',substr(coalesce(nullif(original.body,''),'@'||quotedProject.name,''),1,240),'origin',original.origin)
        WHEN selected.id IS NOT NULL THEN json_object('type','goal','id',selected.id,'text',selected.title)
      END quote,
      substr(p.origin,7) nextApproval, json_extract(q.intent,'$.project') project, coalesce(q.resolved_by,h.resolved_by,mr.receipt,ia.answer_id) resolvedBy,
      (SELECT receipt FROM delivery_checks WHERE origin=m.origin) fileChecks,
      (SELECT json_object('writer',p.name,'reviewer',q.name,'requested',x.revision IS NOT NULL,
        'sources',(SELECT json_group_array(json_extract(j.value,'$.name')) FROM json_each(d.payload) j))
       FROM document_revisions x JOIN assignment_documents d ON d.message_id=x.source
       JOIN agent_runs a ON a.id=x.author JOIN agent_runs b ON b.id=x.reviewer
       JOIN bot_profiles p ON p.goal_id=a.goal_id JOIN bot_profiles q ON q.goal_id=b.goal_id
       WHERE x.receipt=m.id) fileRevision,
      (SELECT CASE WHEN message IS NULL THEN 'available' ELSE 'requested' END FROM file_repairs WHERE origin=m.origin) fileRepair,
      (SELECT json_patch(json_object('writer',p.name,'reviewer',q.name),
          json_object('revise',CASE WHEN json_extract(f.gaps,'$[0].priorDigest') IS NOT NULL THEN json_extract(f.gaps,'$[0].path') END)) FROM file_repairs f
       JOIN reviewed_repairs x USING(owner) JOIN agent_runs a ON a.id=f.owner
       JOIN bot_profiles p ON p.goal_id=a.goal_id JOIN bot_profiles q ON q.goal_id=x.root WHERE f.origin=m.origin) repairTeam,
      (SELECT json_group_array(json_extract(j.value,'$.name')) FROM assignment_documents d, json_each(d.payload) j WHERE d.message_id=m.id) documents,
      (SELECT json_group_array(id ORDER BY position) FROM conversation_images WHERE message_id=m.id) images,
      (SELECT json_group_array(json_object('id',u.id,'subject',u.subject,'cue',u.cue,'projectName',u.project_name,'workspaceId',u.workspace_id,'goal',g.title) ORDER BY u.id)
       FROM project_memory_uses u LEFT JOIN goals g ON g.id=u.goal_id WHERE u.message_id=m.id) projectMemories,
      h.resolved_at directoryResolvedAt,
      w.path directoryPath, (g.state='active' AND w.enabled=1) canRecover,
      CASE WHEN source.id IS NOT NULL THEN json_object(
        'refs',(SELECT json_group_array(json_object('id',g.id,'title',g.title)) FROM main_refs r JOIN goals g ON g.id=r.goal_id WHERE r.message_id=source.id),
        'run',CASE WHEN source.origin GLOB 'run:*' THEN substr(source.origin,5) END
      ) END quotedRecords,
      coalesce((SELECT json_group_array(json_object('id',g.id,'title',g.title)) FROM goals g JOIN main_refs r ON r.goal_id=g.id WHERE r.message_id=m.id),'[]') refs
    FROM main_messages m LEFT JOIN workspaces picked ON picked.id=m.project_id LEFT JOIN main_project_questions q ON q.message_id=m.id
    LEFT JOIN chat_memory_requests mr ON mr.message_id=m.id
    LEFT JOIN main_intake_answers ia ON ia.question_id=m.id
    LEFT JOIN main_messages original ON m.role='user' AND original.id=m.reply_to
    LEFT JOIN workspaces quotedProject ON quotedProject.id=original.project_id
    LEFT JOIN goals selected ON selected.id=m.reply_goal
    LEFT JOIN main_messages source ON source.id=(SELECT source_id FROM chat_quoted_record_sources WHERE message_id=m.id)
    LEFT JOIN directory_holds h ON h.notice_id=m.id LEFT JOIN workspaces w ON w.id=h.workspace_id
    LEFT JOIN goals g ON g.id=h.goal_id
    LEFT JOIN notices n ON n.seq=m.seq LEFT JOIN groups a ON a.goal_id=n.goal_id
    LEFT JOIN main_messages p ON p.seq=a.first_pending
    WHERE m.seq<? AND (n.seq IS NULL OR m.seq=a.latest) ${changed ? `AND m.seq IN (
        SELECT coalesce(a.latest, changed.seq) FROM main_messages changed
        LEFT JOIN notices n ON n.seq=changed.seq LEFT JOIN groups a ON a.goal_id=n.goal_id
        WHERE changed.id IN (SELECT value FROM json_each(?)))` : ""}
      ORDER BY m.seq DESC LIMIT 80`,
      before,
      ...(changed ? [JSON.stringify(changed)] : []),
    )
    .reverse()
    .map(m => {
      const quote = m.quote && JSON.parse(m.quote);
      if (quote?.type === "message") quote.text = readableMessage(quote.role, quote.kind, quote.text);
      const { teamRoot, fileChecks, ...row } = m;
      if (fileChecks && fileChecks !== "[]") row.fileChecks = JSON.parse(fileChecks);
      if (!row.fileRepair) delete row.fileRepair;
      if (row.fileRevision) {
        row.fileRevision = JSON.parse(row.fileRevision);
        row.fileRevision.requested = !!row.fileRevision.requested;
      } else {
        delete row.fileRevision;
        if(row.kind==="problem" && row.fileChecks?.length===1 && row.origin.startsWith("plan:")){
          const offer=imageRevisionView(db,row.id);
          if(offer)row.fileRevision=offer;
        }
      }
      if (row.repairTeam) row.repairTeam = JSON.parse(row.repairTeam);
      else delete row.repairTeam;
      const asking = teamQuestion(db, m);
      if (asking) row.teamQuestion = { name: asking.name, run: asking.run };
      const tasks = teamRoot ? botTasks(db,teamRoot) : [];
      if (teamRoot) row.supplements = supplementView(db, teamRoot, tasks[0]?.status==='running'?tasks[0].run:undefined);
      const team = teamRoot ? tasks.map(t => ({
        name: t.name, stage: t.stage, description: t.description, run: t.run,
        ...teamEditProgress(db,t),
        ...(t.progress && {progress: t.progress}),
        ...(t.liveCheck && {liveCheck:JSON.parse(t.liveCheck)}),
        ...(t.acceptance && {acceptance:t.acceptance}),
        ...(t.budget && {budget: t.budget}),
        ...(t.followup && {reserve:t.followup}),
        ...(t.validation && {validation:t.validation}),
        ...(t.evidence && {evidence:t.evidence}),
        ...(t.correction && {correction:true}),
        ...(t.retryReview && {retryReview:true}),
        ...(t.interrupted_run && {recovered:true}),
        ...(t.compactions && {compactions: t.compactions}),
        ...(t.followupTokens && {followupTokens:t.followupTokens}),
        usage: t.tokens == null ? t.priorTokens ? {total:t.priorTokens, provisional:true} : (t.preview && { ...JSON.parse(t.preview), provisional: true }) : {
          total: t.tokens, input: t.inputTokens, output: t.outputTokens, cachedInput: t.cachedTokens,
        },
        status: t.status === "succeeded" && !t.continued && t.question ? "question"
          : t.status === "succeeded" && !t.reply?.trim() ? "unknown" : t.status,
      })) : undefined;
      const verification = teamRoot && db.one("SELECT state,reason FROM team_verifications WHERE root=? AND state IS NOT NULL",teamRoot);
      if(verification?.state==="blocked")verification.recovery=recoveryView(db,teamRoot,tasks);
      if(verification) verification.retried = db.one("SELECT title FROM check_retries WHERE root=? AND state IN ('passed','failed') ORDER BY rowid DESC LIMIT 1",teamRoot)?.title;
      return {...row, ...(team && {team,teamRoot}), ...(verification && {verification}), body:readableMessage(m.role,m.kind,m.body), images:JSON.parse(m.images), documents:JSON.parse(m.documents), quote,
        projectMemories:JSON.parse(m.projectMemories), refs:JSON.parse(m.refs), quotedRecords:m.quotedRecords && JSON.parse(m.quotedRecords)};
    });
}
function currentRunScope(db: Store, r: Row, checkPreferences: boolean) {
  if (db.one("SELECT 1 FROM team_dispatch WHERE task_key=? OR dispatch_key=?",r.key,r.key)) return false;
  if (!db.one("SELECT 1 FROM public_goals WHERE id=?", r.goal_id)) return false;
  const goal = db.must("SELECT state,constraints_json FROM goals WHERE id=?", r.goal_id);
  if (goal.state === "paused" || goal.state === "archived") return false;
  if (!checkPreferences) return true;
  const scope = db.one("SELECT constraints_json FROM main_run_scope WHERE run_id=?", r.id);
  return !scope || goal.constraints_json === scope.constraints_json;
}

export function deliverUpdate(db: Store, r: Row, event: Row) {
  if (r.finished || r.status === "unknown" || !currentRunScope(db, r, true)) return;
  const question = JSON.parse(event.payload).followup;
  const body = question && !event.title.includes(question) ? event.title + "\n\n" + question : event.title;
  post(db, "assistant", question ? "question" : "update", body, [r.goal_id], "event:" + event.id, null, event.id);
}

export function reportRun(db: Store, r: Row, type: string, title: string) {
  if (!currentRunScope(db, r, type === "succeeded")) return;
  if (type === "succeeded" || type === "failed" || type === "interrupted") {
    const last = db.one(
      `SELECT id,title,json_extract(payload,'$.followup') question,json_extract(payload,'$.delivery') delivery
       FROM raw_events message WHERE run_id=? AND type='agent.message'
       AND NOT EXISTS (SELECT 1 FROM raw_events invalid WHERE invalid.run_id=message.run_id
         AND invalid.type='agent.empty_message' AND json_extract(invalid.payload,'$.original')=message.id)
       AND trim(title,char(9,10,11,12,13,32))<>''
       AND (coalesce(json_extract(payload,'$.phase'),'') <> 'commentary' OR json_extract(payload,'$.followup') IS NOT NULL)
       ORDER BY seq DESC LIMIT 1`,
      r.id,
    );
    const question = type === "succeeded" && last?.question;
    const check = type === "succeeded" && !question ? checkDelivery(db, "run:" + r.id) : undefined;
    // Reconciliation may replay an async message that never reached main chat.
    const sentUpdate = type === "succeeded" && last?.delivery === "async" &&
        db.one("SELECT 1 FROM main_messages WHERE id=?", last.id);
    if (!check && sentUpdate) {
      if (question)
        db.run("INSERT OR IGNORE INTO followup_questions(message_id,run_id,question) VALUES(?,?,?)", last.id, r.id, question);
      return;
    }
    const body = type === "succeeded"
      ? sentUpdate ? say(check?.discovered ? "Documents found in the task folder." : "File delivery checked against the original request.") : last?.title || say("The run ended without a readable reply.")
      : type === "interrupted" && r.thread_id
        ? say("Run interrupted: {0}. Reply “continue task” to resume the original thread.", title)
        : say("Run {0}: {1}", type === "interrupted" ? say("interrupted") : say("incomplete"), title);
    const id = post(
      db,
      "assistant",
      question ? "question" : type === "succeeded" && last && !check?.missing ? "result" : "problem",
      check?.missing ? (check.sourceIssue ?? say("File delivery is incomplete. Check the output paths before accepting the reply.")) + "\n\n" + body :
      question && !body.includes(question) ? body + "\n\n" + question : body,
      [r.goal_id],
      "run:" + r.id,
    );
    if (question)
      db.run("INSERT OR IGNORE INTO followup_questions(message_id,run_id,question) VALUES(?,?,?)", id, r.id, question);
  }
}
function nextLocalTime(cadence: string, clock: string, from: Date) {
  const d = new Date(from);
  const [h, m] = clock.split(":").map(Number);
  d.setHours(h, m, 0, 0);
  if (d <= from) {
    d.setDate(d.getDate() + 1);
    d.setHours(h, m, 0, 0);
  }
  while (cadence === "weekdays" && [0, 6].includes(d.getDay())) {
    d.setDate(d.getDate() + 1);
    d.setHours(h, m, 0, 0);
  }
  return d;
}
export function nextSlot(cadence: string, clock: string, from: Date, secondClock?: string | null) {
  const first = nextLocalTime(cadence, clock, from);
  if (!secondClock) return first.toISOString();
  const second = nextLocalTime(cadence, secondClock, from);
  return (first < second ? first : second).toISOString();
}
function localDateTime(at: string) {
  if (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/.test(at))
    throw new Problem(say("Specify the local date and time."));
  const d = new Date(at);
  if (!Number.isFinite(+d) || d.getDate() !== Number(at.slice(8, 10)))
    throw new Problem(say("Invalid date."));
  return d;
}
function when(a: Intent, instant: Date) {
  const start = a.at ? localDateTime(a.at) : null;
  if (a.cadence === "twice_daily") {
    const times = a.dailyTimes?.length ? a.dailyTimes : ["09:00", "18:00"];
    if (times.length !== 2 || times[0] === times[1] || times.some(t => !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t)))
      throw new Problem(say("Specify two different local times for the twice-daily schedule."));
    const [clock, secondClock] = [...times].sort();
    // Include a slot exactly at a requested future start time.
    const from = start && start > instant ? new Date(+start - 1) : instant;
    return { next: nextSlot(a.cadence, clock, from, secondClock), clock, secondClock };
  }
  if (!start && (a.type === "reminder" || a.type === "reschedule"))
    throw new Problem(say("Specify a reminder time."));
  if (start && start <= instant && a.cadence === "once")
    throw new Problem(say("That time has passed. Choose a future time."));
  const clock = a.at.slice(-5) || "09:00";
  const next = start && start > instant ? start.toISOString() : a.cadence === "once" ? null : nextSlot(a.cadence, clock, instant);
  return { next, clock, secondClock: null };
}
export function progress(db: Store, g: Row) {
  const labels: Record<string, string> = {
    succeeded: say("Last run finished"),
    failed: say("Last run did not finish"),
    unknown: say("Disconnected, awaiting verification"),
    interrupted: say("Last run interrupted"),
    running: say("Running"),
    starting: say("Starting"),
    waiting_approval: say("Awaiting your decision"),
    queued: say("Queued"),
    paused: say("Paused"),
    completed: say("Completed"),
    archived: say("Archived"),
    blocked: say("Blocked"),
  };
  const plan=pendingPlan(db,g.id);
  if(plan) return g.title+" · "+botTasks(db,plan.root).map(t=>"@"+t.name+" "+(labels[t.status]??say("Waiting for earlier steps"))).join(" · ");
  const hold = pendingDirectory(db, g.id);
  if (hold) {
    const enabled = db.must(
      "SELECT enabled FROM workspaces WHERE id=?",
      g.workspace_id,
    ).enabled;
    const next =
      g.state !== "active"
        ? labels[g.state] || g.state
        : !enabled
          ? say("Re-enable this project in Settings first")
          : say("Restore the original directory to resume automatically, or confirm the new location in the chat notice");
    return say("{0} has not started. {1}. {2}.", g.title, hold.reason, next);
  }
  const t = db.one("SELECT * FROM main_tasks WHERE goal_id=?", g.id);
  const r = db.one(
    "SELECT * FROM agent_runs WHERE goal_id=? ORDER BY created DESC,rowid DESC LIMIT 1",
    g.id,
  );
  const next =
    t?.next_at ||
    db.one(
      "SELECT min(next_at) t FROM schedule_jobs WHERE goal_id=? AND state='enabled'",
      g.id,
    )?.t;
  const disabled = !db.must(
    "SELECT enabled FROM workspaces WHERE id=?",
    g.workspace_id,
  ).enabled;
  const facts = [labels[g.state], t?.last_note];
  if (disabled)
    facts.push(say("Project disabled. Re-enable it in Authorized projects to resume"));
  if (t?.mode === "trending") {
    if (t.attempted) facts.push(say("Last attempt: ") + stamp(t.attempted));
    facts.push(
      t.succeeded ? say("Last successful read: ") + stamp(t.succeeded) : say("No successful reads yet"),
    );
  } else if (
    g.state === "active" &&
    !disabled &&
    (!r || r.finished) &&
    db.one(
      "SELECT 1 FROM user_messages WHERE goal_id=? AND status IN ('queued','dispatching')",
      g.id,
    )
  ) {
    facts.push(say("Queued, waiting to start"));
  } else if (r) {
    const waiting = !disabled && g.state === "active" && waitingFor(db, r.id);
    if (waiting)
      return g.title + say(": ") + (r.finished ? "" : (labels[r.status] || r.status) + say(".")) + (waiting.last_answer ? say("Received “") + String(waiting.last_answer).slice(0, 140) + say("”. ") : "") +
        say("Waiting for more information: ") + waiting.question;
    facts.push(labels[r.status] || r.status);
    const receipt = r.status === "succeeded" && db.one("SELECT body title FROM main_messages WHERE origin=?", "run:" + r.id);
    const e = receipt || (r.status === "waiting_approval"
      ? db.one("SELECT title,masked_command FROM inbox_items WHERE run_id=? AND blocking=1 AND status IN ('pending','deferred') ORDER BY created,rowid LIMIT 1", r.id)
      : db.one("SELECT title FROM raw_events WHERE run_id=? AND type IN ('agent.message','run.failed','run.interrupted','system.disconnected','system.reconciled','approval.resolved') ORDER BY seq DESC LIMIT 1", r.id));
    if (e) facts.push(String(e.title).replace(/\s+/g, " ").slice(0, 140));
    if (e?.masked_command)
      facts.push(say("Open Decisions to inspect the full command locally, then allow it once or deny it"));
  } else if (!t?.last_note)
    facts.push(t?.mode === "reminder" ? say("Reminder registered") : say("No runs recorded"));
  if (g.state === "active" && !disabled && next)
    facts.push(say("Next: ") + stamp(next));
  return say("{0}: {1}.", g.title, facts.filter(Boolean).join(say("; ")));
}

const sameName = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

// The UI already selected one assignment. Recognize a complete, direct control
// even when a separate clause says to leave other assignments alone.
function selectedControl(text: string): "stop" | "pause" | undefined {
  const clauses = text.trim().split(/[，,。.!！；;\n]+/u).map(s => s.trim()).filter(Boolean);
  const instructions = clauses.filter(s =>
    !/^(?:(?:其他的?|其余的?|别的|另[一外]份)(?:委托|任务)?(?:保持原样|照常|不变)|everything else stays as it is|leave (?:the others|everything else) alone)$/iu.test(s),
  );
  if (instructions.length !== 1) return;
  const clause = instructions[0];
  if (/^(?:暂停|pause)$/iu.test(clause)) return "pause";
  const verb = /^(?:请)?(?:把|将)?这(?:一)?(?:项|份|个)(?:委托|任务)?(?:先)?(撤回|取消|暂停)$/u.exec(clause)?.[1]
    ?? /^(?:请)?(?:先)?(撤回|取消|暂停)这(?:一)?(?:项|份|个)(?:委托|任务)?$/u.exec(clause)?.[1]
    ?? /^(?:please )?(cancel|withdraw|pause) this (?:one|assignment|task)$/iu.exec(clause)?.[1];
  if (verb) return /^(?:暂停|pause)$/iu.test(verb) ? "pause" : "stop";
}

function currentWorkerQuestion(db: Store, goal: string) {
  return db.one(`SELECT m.* FROM main_messages m JOIN followup_questions f ON f.message_id=m.id
    WHERE f.answer_id IS NULL AND f.run_id=(SELECT id FROM agent_runs WHERE goal_id=? ORDER BY created DESC,rowid DESC LIMIT 1)`, goal);
}

export class MainConversation {
  s: Service;
  route: Interpret;
  assessGroup = assessGroupHelp;
  parseMemory = interpretMemory;
  parseMemoryReply = interpretProjectMemoryReply;
  parseProjectIntake = interpretProjectIntake;
  compareInvestigationCue = equivalentInvestigationCue;
  parseIntakeMaterial = interpretIntakeMaterial;
  readMaterialTiming = interpretMaterialTiming;
  readBatchRepeat = interpretBatchRepeat;
  private tail: Promise<unknown> = Promise.resolve();
  constructor(s: Service, route: Interpret = interpret) {
    this.s = s;
    this.route = route;
  }
  private async reuseInvestigationLabel(action: Intent, source: string) {
    const reading = action.investigation;
    if (!reading || action.type !== "work") return;
    const scope = investigationScope(reading, action.clause ?? source);
    if (!scope) return;
    const candidates = investigationCues(this.s.db, scope);
    if (!candidates.length || candidates.includes(scope.cue)) return;
    const logCues = accountLogCues(scope, action.clause ?? source);
    const known = candidates.filter(cue => logCues.includes(cue.toLowerCase()));
    if (known.length) {
      if (known.length === 1) reading.material = known[0];
      return;
    }
    try {
      const match = await this.compareInvestigationCue(scope, candidates, execMeter(this.s.db, null));
      if (!match) return;
      if (scope.incident) reading.symptom = match;
      else reading.material = match;
    } catch (e) {
      // An optional synonym check must not prevent ordinary project selection.
      if (!(e instanceof Problem) || e.statusCode !== 503) throw e;
    }
  }
  private async routeWithReply(input: Parameters<Interpret>[0], meter: Parameters<Interpret>[1]) {
    const blank = (a: Intent) => (a.type === "talk" || a.type === "clarify" || a.type === "clarify_followup") && !a.text.trim();
    let actions = await this.route(input, meter);
    if (!actions.some(blank)) return actions;
    if (actions.every(blank)) {
      try {
        actions = await this.route({...input, requireVisibleReply:true}, meter);
      } catch (err) {
        if (!(err instanceof Problem && err.statusCode === 503)) throw err;
      }
    }
    const visible = actions.filter(a => a.type !== "talk" || !blank(a));
    if (!visible.length) return [{type:"clarify" as const, target:"", text:missingReply(), at:"", cadence:"once" as const, notify:"always" as const}];
    return visible.map(a => blank(a) ? {...a, text:missingReply()} : a);
  }
  send(input: Send) {
    const log = (stage: string) =>
      this.s.db.run("INSERT INTO conversation_log(stage,message_id) VALUES(?,?)", stage, input.key);
    log("received");
    const task = this.tail.then(async () => {
      log("handling");
      try {
        return await this.handle(input);
      } catch (err) {
        log("handling_failed");
        throw err;
      }
    });
    this.tail = task.catch(() => {});
    return task;
  }
  async drain() {
    await this.tail;
  }
  private accept(a: Intent, instant: Date, project?: Row, imageMessage?: string, brief?: AcceptedBrief, explicitBot?: Row, teamProjectOnly = false) {
    const { db } = this.s;
    const { next, clock, secondClock } = when(a, instant);
    const startNow = !a.at && a.cadence !== "twice_daily";
    const immediate = a.type === "work" && startNow;
    const key = uid();
    const summary = a.text.trimStart().split("\n", 1)[0].slice(0, 80);
    const title = brief && !brief.request.includes(summary) && !brief.clarification?.includes(summary)
      ? (brief.request || brief.clarification || a.text).trimStart().split("\n", 1)[0].slice(0, 80)
      : summary;
    if (a.team?.length) {
      if (!immediate || a.cadence !== "once" || imageMessage || a.botId || a.target)
        throw new Problem(say("Only new, immediate assignments can use automatic teams."));
      return acceptTeam(this.s, a.team, brief?.request ?? a.text, a.assignmentName ?? title, project?.id, teamProjectOnly);
    }
    const bot = explicitBot ?? (a.type==="work" && a.botId
      ? db.must("SELECT bots.* FROM bots JOIN routing_bots ON bot_id=id WHERE id=?",a.botId) : undefined);
    if (bot) checkDestination(botFolders(db,bot.id),project?.id);
    const g = this.s.createCommission(
      brief?.request ?? a.text, key, project?.id, immediate, a.assignmentName ?? title, brief?.clarification, bot, a.type==="work",
    );
    if (immediate && imageMessage) db.run("UPDATE user_messages SET image_message=? WHERE id=?", imageMessage, key);
    if (immediate && a.workload) db.run("UPDATE user_messages SET workload=? WHERE id=?", a.workload, key);
    db.run(
      "INSERT INTO main_tasks(goal_id,mode,cadence,clock,second_clock,next_at,notify,workload,language,image_message) VALUES(?,?,?,?,?,?,?,?,?,?)",
      g.id,
      a.type,
      a.cadence,
      clock,
      secondClock,
      a.type === "trending" && startNow ? instant.toISOString() : next,
      a.notify,
      a.workload ?? null,
      language(),
      imageMessage ?? null,
    );
    const location = project ?? db.one("SELECT name FROM workspaces JOIN bot_goal_folders ON goal_id=? WHERE id=?",g.id,g.workspace_id);
    const destination = location ? say(" Work will run in “{0}”.", location.name) : "";
    const delivery = a.type === "trending"
      ? (a.notify === "changes" ? say(" I will report new matches when I find them.") : say(" I will send the agreed trending report."))
      : immediate ? say(" Queued for execution.") : "";
    const cadence = secondClock ? say(" (daily at {0} and {1})", clock, secondClock)
      : a.cadence === "weekdays" ? say(" (weekdays)") : a.cadence === "daily" ? say(" (daily)") : "";
    const schedule = next ? say(" Next {0}: {1}{2}.", a.type === "reminder" ? say("reminder") : say("run"), stamp(next), cadence) : "";
    const answer = say("Accepted “{0}”.{1}{2}{3}", g.title, destination, delivery, schedule);
    return { goal: g.id as string, answer: bot ? "@"+bot.name+" · "+answer : answer };
  }
  async decideProjectCard(id: string, decision: ProjectDecision) {
    const { db } = this.s;
    const card = db.must("SELECT * FROM main_messages WHERE id=?", id);
    if (card.kind !== "project" || !db.one("SELECT 1 FROM main_project_questions WHERE message_id=?", id))
      return this.resolveProject(id, decision);
    const pending = await pendingMemoryProject(db, card, text => this.parseMemory(text, execMeter(db, null)));
    if (!pending) return this.resolveProject(id, decision);
    const prior = db.one("SELECT resolved_by,decision FROM main_project_questions WHERE message_id=?", id);
    if (prior?.resolved_by) {
      const saved = JSON.parse(prior.decision);
      if (saved.kind === decision.kind && (decision.kind !== "select" || saved.workspaceId === decision.workspaceId))
        return {id:prior.resolved_by};
      throw new Problem(say("This memory question was already answered. Check the latest memory message."), 409);
    }
    const project = decision.kind === "select" && db.projects().find(p => p.id === decision.workspaceId && p.enabled);
    if (!project && decision.kind !== "cancel") throw new Problem(say("Choose an authorized project."));
    return db.tx(() => finishMemoryProject(db, pending, uid(), project ? project.name : say("Memory change cancelled."),
      project ? {kind:"select", project} : {kind:"cancel"}, card));
  }
  resolveProject(id: string, decision: ProjectDecision, reply?: Send & {oneTimeChoice?: boolean},
    older?: {original: Row; intent: Intent}) {
    const { db } = this.s;
    return db.tx(() => {
      if (older && !db.one("SELECT 1 FROM main_project_questions WHERE message_id=?", id)) {
        const {original, intent} = older;
        saveProjectQuestion(db, id, original.id, intent, {request: original.body}, original.created);
        db.run("UPDATE main_messages SET kind='project' WHERE id=?", id);
      }
      const q = db.must(
        "SELECT * FROM main_project_questions WHERE message_id=?",
        id,
      );
      if (q.resolved_by) {
        const previous: ProjectDecision | null = JSON.parse(q.decision ?? "null");
        // The button supplies enable=false for an active project. A typed
        // answer may omit it. Both confirm the same recorded destination.
        const same = previous?.kind === "select" && decision.kind === "select"
          ? previous.workspaceId === decision.workspaceId
          : q.decision === JSON.stringify(decision);
        if (!same)
          throw new Problem(say("The project was already selected. Check the latest reply."), 409);
        return { id: q.resolved_by as string };
      }
      const { brief, ...a } = pendingProjectAssignment.parse(JSON.parse(q.intent));
      let project: Row | undefined;
      if (decision.kind === "authorize") {
        project = db.workspace(decision.path, decision.name);
      } else if (decision.kind === "select") {
        project = db.projects().find((p) => p.id === decision.workspaceId);
        if (!project) throw new Problem(say("Choose an authorized project."));
        if (!project.enabled && !decision.enable)
          throw new Problem(say("Confirm re-enabling this disabled project."));
        if (!project.enabled)
          db.run("UPDATE workspaces SET enabled=1 WHERE id=?", project.id);
      }
      const created =
        decision.kind !== "cancel"
          ? this.accept(a, new Date(q.asked_at), project,
              db.one("SELECT message_id FROM main_input_images WHERE message_id=? LIMIT 1", q.request_id)?.message_id, brief)
          : null;
      const refs = created ? [created.goal] : [];
      const user = post(
        db,
        "user",
        "message",
        reply
          ? redact(reply.text)
          : project
            ? say("Use project “{0}”", project.name)
            : created
              ? say("Use a separate workspace")
              : say("Cancel this assignment"),
        refs,
        "project-answer:" + id,
        reply ? reply.replyTo || null : id,
        reply?.key || uid(),
        reply?.focus ?? null,
      );
      if (reply?.workspaceId) db.run("UPDATE main_messages SET project_id=? WHERE id=?",reply.workspaceId,user);
      if (created && this.s.config().memoryMode === "automatic") {
        const source = a.clause ?? brief?.request ?? db.must("SELECT body FROM main_messages WHERE id=?",q.request_id).body;
        rememberAssignmentNotes(db,created.goal,matchingMemories(db,source,a.text,"automatic",a.subject,!!brief));
      }
      if (created) {
        db.run("INSERT INTO main_refs VALUES(?,?)", q.request_id, created.goal);
        linkMaterialAssignment(db,q.request_id,created.goal);
      }
      post(
        db,
        "assistant",
        "ack",
        created?.answer || say("Cancelled “{0}”.", a.text),
        refs,
        "ack:" + user,
        user,
      );
      db.run(
        "UPDATE main_project_questions SET resolved_by=?,decision=? WHERE message_id=?",
        user,
        JSON.stringify(decision),
        id,
      );
      if (created && a.activity !== undefined && !reply?.oneTimeChoice && this.s.config().memoryMode !== "off") {
        const source = db.must("SELECT body FROM main_messages WHERE id=?", q.request_id).body;
        observeProjectChoice(db, a, source, user, project);
      }
      return { id: user };
    });
  }
  private async answerOlderProjectQuestion(card: Row | undefined, input: Send) {
    if (!card || card.role !== "assistant" || !["question", "ack"].includes(card.kind) ||
      card.origin !== "ack:" + card.reply_to || !couldAskForWorkingProject("", card.body)) return;
    const { db } = this.s;
    const projects = db.projects();
    const answer = writtenProjectDecision(input.text, projects);
    if (!answer) return;
    const original = db.one(`SELECT u.* FROM main_messages u WHERE u.id=? AND u.role='user' AND u.reply_goal IS NULL
      AND NOT EXISTS (SELECT 1 FROM main_refs WHERE message_id IN (?,u.id,u.reply_to))`, card.reply_to, card.id);
    if (!original) return;
    const prior = db.all(`SELECT a.body FROM main_messages a WHERE a.role='user' AND
      (a.reply_to=? OR (a.reply_to IS NULL AND a.seq=(SELECT min(seq) FROM main_messages WHERE seq>?)))
      AND EXISTS (SELECT 1 FROM main_refs WHERE message_id=a.id)`, card.id, card.seq);
    if (prior.some(a => writtenProjectDecision(a.body, projects)))
      throw new Problem(say("Project already selected. Reply to the acceptance message."), 409);
    if (answer.decision.kind === "select" && requiresApprovalToStart(original.body)) {
      return db.tx(() => {
        const user = post(db, "user", "message", redact(input.text), [], "in:" + input.key, input.replyTo ?? null, input.key);
        post(db, "assistant", "ack", say("Your project choice is recorded. Work is waiting for your separate approval."), [], "ack:" + user, user);
        return {id: user};
      });
    }
    if (!couldAskForWorkingProject(original.body, card.body)) return;
    const intent = await this.parseProjectIntake(original.body, card.body, new Date(original.created), execMeter(db,null));
    if (!intent) return;
    return this.resolveProject(card.id, answer.decision, {...input, oneTimeChoice: answer.once}, {original, intent});
  }
  resolveDirectory(id: string, path?: string, reply?: Send) {
    const { db } = this.s;
    return db.tx(() => {
      const hold = db.must(
        "SELECT * FROM directory_holds WHERE notice_id=?",
        id,
      );
      if (hold.resolved_at) {
        if (path && path !== hold.replacement_path)
          throw new Problem(say("This folder change was already handled. Check the assignment."), 409);
        if (!reply) return { id: hold.resolved_by ?? id };
      }
      const refs = [hold.goal_id];
      const key = reply?.key ?? uid();
      const user = post(
        db,
        "user",
        "message",
        reply
          ? redact(reply.text)
          : path
            ? say("Confirm the new assignment folder: {0}", path)
            : say("Original folder restored. Continue"),
        refs,
        "in:" + key,
        reply ? (reply.replyTo ?? null) : id,
        key,
        reply?.focus ?? null,
      );
      let answer: string;
      try {
        answer = hold.resolved_at
          ? say("The folder issue has been resolved. {0}", progress(db, this.s.goal(hold.goal_id)))
          : releaseDirectory(db, hold, user, path);
      } catch (e) {
        if (!reply || path || !(e instanceof DirectoryUnavailable)) throw e;
        answer = say("{0}. Work is waiting for the original folder. You can also confirm a new location in the notice.", e.message);
      }
      post(db, "assistant", "ack", answer, refs, "ack:" + user, user);
      return { id: user };
    });
  }
  private continueInProject(b: Send, reply: Row, project: Row) {
    const { db } = this.s;
    return db.tx(() => {
      const followup = followupFor(db, reply);
      const runId = followup?.run ?? (reply.origin?.startsWith("run:") ? reply.origin.slice(4) : undefined);
      const run = runId && this.s.run(runId);
      if (!run || followup?.clarification?.plan || (b.focus && b.focus !== run.goal_id) ||
          !db.one("SELECT 1 FROM dispatchable_goals WHERE id=?", run.goal_id))
        throw new Problem(say("This result cannot start a continuation."), 409);
      db.allowed(project.id);
      const goal = run.goal_id;
      const user = post(db, "user", "message", redact(b.text), [goal], "in:" + b.key, b.replyTo ?? null, b.key, b.focus ?? null);
      if (b.workspaceId) db.run("UPDATE main_messages SET project_id=? WHERE id=?",b.workspaceId,user);
      if (b.images?.length) attachImages(db, user, b.images);
      const request = [redact(b.text), say("Continue the original request in {0}.", project.name),
        say("Previous result ({0}): {1}", run.created, followup?.original ?? reply.body)].join("\n");
      const hasQuestion = followup && db.one("SELECT 1 FROM followup_questions WHERE message_id=?",followup.message);
      if (hasQuestion) {
        if (!answerFollowup(db, followup, user, request, {revised:true, clause:redact(b.text)}))
          throw new Problem(say("This result cannot start a continuation."), 409);
        if (followup.clarification) resolveFollowupClarification(db,followup,user);
      } else {
        const latest = db.one("SELECT id FROM agent_runs WHERE goal_id=? ORDER BY created DESC,rowid DESC LIMIT 1",goal);
        if (latest?.id !== run.id || run.status !== "succeeded" ||
            db.one("SELECT 1 FROM user_messages WHERE goal_id=? AND status IN ('queued','dispatching')",goal))
          throw new Problem(say("This result cannot start a continuation."), 409);
        db.run("INSERT INTO user_messages(id,goal_id,scope,ref,content,created,status,source_run) VALUES(?,?,'goal',?,?,?,'queued',?)",
          user,goal,goal,request,now(),run.id);
      }
      db.run("UPDATE user_messages SET project_id=? WHERE id=?",project.id,user);
      post(db,"assistant","ack",say("Queued to continue in “{0}”.",project.name),[goal],"ack:"+user,user);
      return {id:user};
    });
  }
  private async assignDocuments(b: Send, text: string, project?: Row) {
    const { db } = this.s;
    // The caption alone selects the executor. Never parse attachment contents
    // as routing instructions, schedule changes or approvals.
    const planned=b.documentTeam && await planDocuments(db,this.route,text,b.documentTeam,project?.id,b.sharedTaskFolder);
    const steps = botPlan(db, text);
    if (b.sharedTaskFolder && !steps && !planned)
      throw new Problem(say("A shared task folder requires a team without configured folders."), 409);
    const named = !steps && mentionedBot(db, text);
    if (named && named.daily) throw new Problem(say("Attach documents to an immediate task."));
    if (b.imageTeam || (steps && b.images)) checkRecipients(db,steps,b.imageTeam);
    const manual = b.imageReviewFolder && steps ? imageReviewSteps(db,steps) : steps;
    return db.tx(() => {
      const user = post(db, "user", "message", text, [], "in:" + b.key, null, b.key);
      if (project) db.run("UPDATE main_messages SET project_id=? WHERE id=?", project.id, user);
      if (b.images) attachImages(db, user, b.images);
      const created = planned ? acceptTeam(this.s,planned(),text,text.split("\n")[0].slice(0,80),project?.id,false,b.sharedTaskFolder)
        : manual ? queuePlan(this.s, manual, project?.id, undefined, b.sharedTaskFolder || b.imageReviewFolder) : this.accept({
        type:"work", target:"", text:named ? named.request : text, at:"", cadence:"once", notify:"always",
      }, new Date(), project, b.images ? user : undefined, undefined, named ? named.bot : undefined);
      db.run("INSERT INTO main_refs VALUES(?,?)", user, created.goal);
      if (b.documents) storeDocuments(db, user, created.goal, b.documents, true);
      if (b.imageTeam) storeRecipients(db,created.goal,user,b.imageTeam);
      if (b.imageReviewFolder) db.run("INSERT INTO image_workspaces SELECT ?,workspace_id,id FROM goals WHERE id=?", user, created.goal);
      if (b.sharedTaskFolder) db.run("INSERT INTO document_workspaces SELECT ?,workspace_id FROM goals WHERE id=?",user,created.goal);
      if(b.documentTeam)db.run("INSERT INTO document_teams VALUES(?,?)",user,JSON.stringify(b.documentTeam));
      post(db, "assistant", "ack", created.answer, [created.goal], "ack:" + user, user);
      return { id: user };
    });
  }
  private receiveMedia(b: Send, text: string, reply?: Row) {
    const { db } = this.s;
    const images = b.images;
    const instruction = text || say("Analyze the attached images.");
    return db.tx(() => {
      const related = reply ? db.all("SELECT goal_id FROM main_refs WHERE message_id=?", reply.id) : [];
      if (!b.focus && related.length > 1) throw new Problem(say(b.documents ? "Send documents to a single assignment or an explicit Bot team." : "Select the assignment that should receive the images."));
      const selected = b.focus ?? related[0]?.goal_id;
      const open = selected && (!reply || reply.kind === "status") ? currentWorkerQuestion(db, selected) : undefined;
      const question = open ?? reply ?? (!b.workspaceId && db.one("SELECT * FROM main_messages ORDER BY seq DESC LIMIT 1"));
      const followup = question && (reply || question.kind === "question") ? followupFor(db, question) : undefined;
      const target = selected ?? followup?.goal;
      if (b.documents && target && (pendingPlan(db,target) || followup?.clarification?.plan))
        throw new Problem(say("Resolve the pending plan before adding documents."));
      if (followup?.goal === target && followup?.clarification?.plan)
        throw new Problem(say("The approach is waiting for your approval. Add a caption to confirm it or explain what to do with these images."));
      const goal = target ? this.s.goal(target) : this.s.createCommission(instruction, b.key, b.workspaceId);
      const user = post(db, "user", "message", text, [goal.id], "in:" + b.key, b.replyTo ?? null, b.key, b.focus ?? null);
      if (b.workspaceId) db.run("UPDATE main_messages SET project_id=? WHERE id=?",b.workspaceId,user);
      if (images) attachImages(db, user, images);
      if (b.documents) storeDocuments(db, user, goal.id, b.documents, false);
      if (target) {
        const mode = db.one("SELECT mode FROM main_tasks WHERE goal_id=?", target)?.mode;
        if (goal.state !== "active" || goal.provider === "demo" || (mode && mode !== "work"))
          throw new Problem(say(b.documents ? "Choose an active main chat assignment for the documents." : "Choose a resumable assignment or remove the link to send images."));
        if (followup && followup.goal === target) {
          if (!answerFollowup(db, followup, user, instruction))
            throw new Problem(say(b.documents ? "Choose an active main chat assignment for the documents." : "This question can no longer receive information. Remove the link to send images."));
        } else {
          const prior = db.one("SELECT id FROM agent_runs WHERE goal_id=? AND thread_id IS NOT NULL ORDER BY created DESC,rowid DESC LIMIT 1", target);
          db.run("INSERT INTO user_messages(id,goal_id,scope,ref,content,created,status,source_run) VALUES(?,?,'goal',?,?,?,'queued',?)", user,target,target,instruction,now(),prior?.id ?? null);
        }
      }
      post(db, "assistant", "ack", b.documents ? say("Documents received and queued with this assignment.") : say("Images received and queued for analysis."), [goal.id], "ack:" + user, user);
      return { id: user };
    });
  }
  async handle(b: Send) {
    const { db } = this.s,
      text = redact(b.text);
    const previous = db.one("SELECT * FROM main_messages WHERE id=?", b.key);
    if (previous) {
      if (
        previous.role !== "user" ||
        previous.body !== text ||
        !sameRecipients(db,b.key,b.imageTeam) ||
        !!db.one("SELECT 1 FROM image_workspaces WHERE message=?", b.key) !== !!b.imageReviewFolder ||
        db.one("SELECT payload FROM assignment_documents WHERE message_id=?",b.key)?.payload !== (b.documents && packet(b.documents)) ||
        (b.documents && !!db.one("SELECT 1 FROM document_workspaces WHERE message=?",b.key) !== !!b.sharedTaskFolder) ||
        (b.documents && db.one("SELECT candidates FROM document_teams WHERE message=?",b.key)?.candidates !==
          (b.documentTeam && JSON.stringify(b.documentTeam))) ||
        previous.project_id !== (b.workspaceId ?? null) ||
        JSON.stringify(db.all("SELECT id FROM conversation_images WHERE message_id=? ORDER BY position", b.key).map(i => i.id)) !== JSON.stringify(b.images ?? []) ||
        previous.reply_to !== (b.replyTo || null) ||
        db.one("SELECT source_run FROM review_answers WHERE message=?",b.key)?.source_run !== b.answerRun ||
        (previous.reply_goal && previous.reply_goal !== b.focus)
      )
        throw new Problem(say("Message ID conflict"), 409);
      return { id: b.key };
    }
    if (b.answerRun && b.replyTo) return answerTeamQuestion(db, b.replyTo, b.answerRun, b.key, text);
    const reply = b.replyTo
      ? db.must("SELECT * FROM main_messages WHERE id=?", b.replyTo)
      : undefined;
    const selectedProject = b.workspaceId ? db.projects().find(p => p.id === b.workspaceId && p.enabled) : undefined;
    if (b.workspaceId && !selectedProject) throw new Problem(say("Choose an authorized project."));
    if (b.documents) {
      if (b.focus && (reply || !db.one("SELECT 1 FROM main_refs WHERE goal_id=?",b.focus)))
        throw new Problem(say("Choose an active main chat assignment for the documents."));
      if (!text || ((reply || b.focus) && b.workspaceId))
        throw new Problem(say("Attachments need a task description. Use a new message for a different project."));
      if (reply || b.focus) {
        if (reply && !db.one("SELECT 1 FROM main_refs WHERE message_id=?",reply.id))
          throw new Problem(say("Send documents to a single assignment or an explicit Bot team."));
        return this.receiveMedia(b, text, reply);
      }
      return this.assignDocuments(b, text, selectedProject);
    }
    if (b.imageTeam) return this.assignDocuments(b, text, selectedProject);
    const plan=!reply && !b.focus && botPlan(db,text);
    if(plan) {
      if(b.images?.length) throw new Problem(imageTeamChanged());
      return commissionPlan(this.s,plan,b.key,text,selectedProject?.id);
    }
    const directBot = !reply && !b.focus && mentionedBot(db,text);
    if (directBot) return db.tx(()=>{
      const user=post(db,"user","message",text,[],"in:"+b.key,null,b.key);
      if (selectedProject) db.run("UPDATE main_messages SET project_id=? WHERE id=?",selectedProject.id,user);
      if (b.images?.length) attachImages(db,user,b.images);
      const instant=new Date();
      const at=directBot.daily ? instant.toLocaleDateString("sv-SE")+"T"+directBot.daily : "";
      const created=this.accept({type:"work",target:"",text:directBot.request,at,cadence:directBot.daily?"daily":"once",notify:"always"},
        instant,selectedProject,b.images?.length?user:undefined,undefined,directBot.bot);
      db.run("INSERT INTO main_refs VALUES(?,?)",user,created.goal);
      post(db,"assistant","ack",created.answer,[created.goal],"ack:"+user,user);
      return {id:user};
    });
    const connectorReply = connectorMessage(db, b, text, reply);
    if (connectorReply) return connectorReply;
    if (selectedProject && mayRequestProjectDefault(text)) {
      const plan = await this.parseMemory(text,execMeter(db,null),undefined,selectedProject.name);
      if (plan.op === "save" && plan.kind === "project")
        return db.tx(() => {
          const result = proposeMemory(db,b.key,text,plan,reply,undefined,selectedProject);
          if (b.images?.length) attachImages(db,result.id,b.images);
          db.run("UPDATE main_messages SET project_id=?,reply_goal=? WHERE id=?",selectedProject.id,b.focus ?? null,result.id);
          return result;
        });
    }
    if (selectedProject && (reply || b.focus)) {
      if (reply?.kind === "project" && !b.text && !b.images?.length) {
        const memory = await pendingMemoryProject(db,reply,source => this.parseMemory(source,execMeter(db,null)));
        if (memory) return db.tx(() => {
          const receipt = finishMemoryProject(db,memory,b.key,b.text,{kind:"select",project:selectedProject},reply);
          db.run("UPDATE main_messages SET project_id=? WHERE id=?",selectedProject.id,receipt.id);
          return receipt;
        });
        return this.resolveProject(reply.id,{kind:"select",workspaceId:selectedProject.id},{...b,oneTimeChoice:true});
      }
      const result = reply ?? currentWorkerQuestion(db,b.focus!) ?? db.one(
        "SELECT m.* FROM main_messages m JOIN agent_runs r ON m.origin='run:'||r.id WHERE r.goal_id=? ORDER BY m.seq DESC LIMIT 1", b.focus!);
      if (!result || result.role !== "assistant" || !(result.origin?.startsWith("run:") || followupFor(db,result)))
        throw new Problem(say("Reply to the investigation result to continue in this project."));
      return this.continueInProject(b,result,selectedProject);
    }
    if (reply?.role === "assistant" && (reply.origin?.startsWith("run:") || reply.kind === "question" && followupFor(db,reply))) {
      const name = correctionProjectName(text);
      if (name) {
        const project = correctedProject(db.projects(), name);
        if (!project) throw new Problem(say("Choose an enabled project matching “{0}”.",name));
        return this.continueInProject(b,reply,project);
      }
    }
    if (!selectedProject && !b.images?.length && !b.focus) {
      const memoryCard = reply ?? db.one("SELECT * FROM main_messages ORDER BY seq DESC LIMIT 1");
      if (memoryCard?.role === "assistant" && ["question", "ack", "project"].includes(memoryCard.kind)) {
        const pending = await pendingMemoryProject(db, memoryCard, source => this.parseMemory(source, execMeter(db, null)));
        if (pending) {
          const choice = await memoryProjectAnswer(text, db.projects(), source => this.parseMemoryReply(source, execMeter(db,null)));
          if (choice) return db.tx(() => finishMemoryProject(db, pending, b.key, text, choice, reply));
        }
      }
      const answer = text.trim().replace(/[。.!！]$/, "");
      const accept = /^(好|好的|可以|是|记住吧|记住这个项目|yes|sure|remember it)$/i.test(answer);
      if (accept || /^(不用|不用了|不用记住?|不要|不了|不记|先不用|不再提醒|no|no thanks|don't remember it)$/i.test(answer)) {
        const message = reply ?? db.one("SELECT id,origin FROM main_messages ORDER BY seq DESC LIMIT 1");
        if (message?.origin.startsWith("project-memory-suggestion:")) {
          return db.tx(() => {
            const id = post(db, "user", "message", text, [], "in:" + b.key, reply?.id ?? null, b.key);
            decideMemory(db, message.id, accept, this.s.config().memoryMode);
            return { id };
          });
        }
      }
      const linked = reply && ["memory", "memory-receipt"].includes(reply.kind)
        ? linkedMemoryRequest(db, reply.id) : undefined;
      const projectChange = !reply ? scopedProjectChange(db, text) : undefined;
      if (linked || projectChange || (!reply && memoryCommand(text))) {
        const entry = linked && db.one(
          "SELECT subject,cue,kind FROM chat_memory WHERE id=? AND kind IS NOT NULL", linked.memory_id,
        );
        const plan = projectChange ?? directMemoryChange(db, text, entry) ?? await this.parseMemory(
          text, execMeter(db, null), entry ? { subject: entry.subject, cue: entry.cue, kind: entry.kind } : undefined,
        );
        if (linked || plan.op !== "ordinary")
          return db.tx(() => proposeMemory(db, b.key, text, plan, reply));
      }
    }
    const simpleImage = !text || /^(?:读图|分析图片|看图|analy[sz]e (?:the )?image)[。.!！]?$/i.test(text);
    if (b.focus) this.s.goal(b.focus);
    // A bare project name can answer the last request only when it has a
    // single open question. Explicit replies also work after other messages.
    const pending = b.replyTo
      ? db.all(
          "SELECT * FROM main_project_questions WHERE message_id=?",
          b.replyTo,
        )
      : !b.focus && !selectedProject
        ? db.all(`SELECT * FROM main_project_questions WHERE resolved_by IS NULL AND
          request_id=(SELECT id FROM main_messages WHERE role='user' ORDER BY seq DESC LIMIT 1)`)
        : [];
    const separateFromProject = pending.length === 1 && !!b.replyTo && startsSeparateAssignment(text);
    if (pending.length === 1 && !separateFromProject) {
      const question = pending[0];
      const written = writtenProjectDecision(text, db.projects());
      if (written)
        return this.resolveProject(question.message_id, written.decision, {...b, oneTimeChoice: written.once});
      if (question.resolved_by)
        throw new Problem(say("Project already selected. Reply to the acceptance message."), 409);
      if (b.replyTo)
        throw new Problem(say("Confirm a project below the question or reply with an enabled project name."));
    } else if (!selectedProject && !pending.length && !b.focus && !b.images?.length) {
      const last = reply ?? db.one("SELECT * FROM main_messages ORDER BY seq DESC LIMIT 1");
      const handled = await this.answerOlderProjectQuestion(last, b);
      if (handled) return handled;
    }
    const goals = db.all(
      `SELECT g.id,g.title,g.state,g.updated,h.notice_id directoryNotice FROM public_goals g
       LEFT JOIN directory_holds h ON h.goal_id=g.id AND h.resolved_at IS NULL ORDER BY g.updated DESC`,
    );
    const recent = db
      .all(
        "SELECT id,role,kind,substr(body,1,400) body,created FROM main_messages WHERE kind IN('message','ack','question','status','answer','directory') ORDER BY seq DESC LIMIT 8",
      )
      .reverse();
    const last = selectedProject ? undefined : recent.at(-1);
    const refs = (id: string) =>
      db
        .all("SELECT goal_id FROM main_refs WHERE message_id=?", id)
        .map((r) => r.goal_id as string);
    // Read the actual last message: the abbreviated routing history omits results.
    const latest = reply ?? (selectedProject ? undefined : db.one("SELECT * FROM main_messages ORDER BY seq DESC LIMIT 1"));
    const directoryAnswer = latest?.kind === "question" && couldAskForWorkingProject("",latest.body) &&
      writtenProjectDecision(text,db.projects());
    const intake = !b.focus && !directoryAnswer ? pendingMaterial(db,latest) : undefined;
    const websiteReport = !reply && !b.focus && !b.images?.length ? directWebsiteReport(text) : undefined;
    // Older versions recorded an unsupported schedule as a question. Repeating
    // the same complete request supplies no new material to that question.
    const repeatsReport = websiteReport && intake?.request === text && !intake.answered && !intake.previous.length;
    let material: IntakeMaterialReading | undefined;
    if (intake && !repeatsReport) {
      const repeated = intake.answered !== undefined && intake.answered === text;
      if (!repeated) material = await this.parseIntakeMaterial({request:intake.request, question:intake.questionText,
        previous:intake.previous, answer:text, attachedImages:b.images?.length ?? 0, needsApproval:intake.needsApproval},execMeter(db,null));
      if (repeated || (material && material.kind !== "unrelated" && (material.kind !== "complete" || intake.answered !== undefined))) {
        const reading = material;
        return db.tx(() => {
          const user = post(db,"user","message",text,[],"in:"+b.key,b.replyTo ?? null,b.key);
          if (b.images?.length) attachImages(db,user,b.images);
          if (db.one("SELECT 1 FROM main_intake_answers WHERE question_id=?",intake.question)) {
            post(db,"assistant","ack",say("This clarification was already answered. Check the latest message."),[],"ack:"+user,user);
          } else if (reading && (reading.kind === "partial" || reading.kind === "held" || reading.kind === "declined")) {
            const body = reading.kind === "partial" ? redact(reading.question) : reading.kind === "held"
              ? say("I have your material. Work is waiting for your separate approval to start.") : say("Cancelled the pending assignment.");
            const next = post(db,"assistant",reading.kind === "declined" ? "ack":"question",body,[],"intake:"+user,user);
            db.run("INSERT INTO main_intake_answers VALUES(?,?,?,?,?)",intake.question,intake.original,user,reading.kind === "declined" ? null:next,reading.kind);
          }
          return {id:user};
        });
      }
    }
    if (material?.kind !== "complete" && b.images?.length && simpleImage && !reply?.origin.startsWith("followup-clarify:") &&
      (b.focus || !reply || db.one("SELECT 1 FROM main_refs WHERE message_id=?", reply.id)))
      return this.receiveMedia(b, text, reply);
    const bound = b.replyTo ? refs(b.replyTo) : b.focus ? [b.focus] : [];
    const adjacentResult = !reply && !b.focus && latest?.kind === "result";
    // A separate action can still be waiting for its target after the worker
    // answering the first clause has delivered. Use only its own question.
    const answerName = goals.some(g => sameName(g.title, text)) ? text.trim() : selectedAssignmentName(text);
    const lastQuestion =
      adjacentResult && goals.some((g) => sameName(g.title, answerName ?? text))
        ? db.one(`SELECT * FROM main_messages WHERE kind='question'
          AND reply_to=(SELECT id FROM main_messages WHERE role='user' ORDER BY seq DESC LIMIT 1)
          ORDER BY seq DESC LIMIT 1`)
        : latest;
    const selectionQuestion =
      !b.focus && /^(?:additional|control)-question:/u.test(lastQuestion?.origin ?? "")
        ? lastQuestion
        : undefined;
    // Every retry of this question shares the original user message's ID.
    // The first successful selection posts a unique, durable acknowledgement.
    const selectionKey = selectionQuestion?.origin.split(":")[1];
    const receipt = selectionKey && "additional-answer:" + selectionKey;
    const alreadySelected =
      receipt && db.one("SELECT id FROM main_messages WHERE origin=?", receipt);
    const selection = alreadySelected ? undefined : selectionQuestion;
    const controlQuestion = selectionQuestion?.origin.startsWith("control-question:")
      ? db.one(`SELECT q.id,q.origin,u.body request FROM main_messages q JOIN main_messages u ON q.reply_to=u.id
                WHERE q.reply_to=? AND q.origin LIKE 'control-question:%' ORDER BY q.seq LIMIT 1`, selectionKey) : undefined;
    const [, , savedType, tier] = String(controlQuestion?.origin ?? "").split(":");
    const originalType = isLifecycleOperation(savedType) ? savedType : undefined;
    const originalWorkload = tier === "light" || tier === "standard" || tier === "deep" ? tier : undefined;
    const offered = controlQuestion ? refs(controlQuestion.id) : [];
    const offeredIds = new Set(offered);
    const options = offeredIds.size ? goals.filter(g => offeredIds.has(g.id)) : goals;
    const answerMatches = controlQuestion && answerName
      ? matchingGoalNames(options, answerName, offeredIds.size ? 1 : 2) : [];
    const choice = answerMatches.length === 1 ? answerMatches[0] : undefined;
    let questionMessage =
      reply ??
      (latest?.kind === "question" || adjacentResult ? latest : undefined);
    // Work accepted in the same message may deliver between asking for the
    // remaining field and receiving it. Keep that unanswered question reachable.
    if (adjacentResult) {
      const remaining = db.one(`SELECT m.* FROM followup_questions f JOIN main_messages m ON m.id=f.message_id
        JOIN followup_questions previous ON previous.answer_id=m.reply_to AND previous.run_id=f.run_id
        JOIN agent_runs r ON r.id=f.run_id JOIN dispatchable_goals g ON g.id=r.goal_id
        WHERE f.answer_id IS NULL AND previous.answer_text IS NOT NULL
        AND m.reply_to=(SELECT id FROM main_messages WHERE role='user' ORDER BY seq DESC LIMIT 1)
        AND r.id=(SELECT id FROM agent_runs WHERE goal_id=g.id ORDER BY created DESC,rowid DESC LIMIT 1)`);
      if (remaining) questionMessage=remaining;
    }
    const statusGoals = latest?.kind === "status" ? refs(latest.id) : [];
    const questionGoal = !b.replyTo && b.focus ? b.focus : statusGoals.length === 1 ? statusGoals[0] : undefined;
    if (questionGoal && (!reply || reply.kind === "status"))
      questionMessage = currentWorkerQuestion(db, questionGoal);
    const candidate = questionMessage && followupFor(db, questionMessage);
    const followup = selectionQuestion || (b.focus && b.focus !== candidate?.goal) ? undefined : candidate;
    const possibleLegacyQuestion = adjacentResult && questionMessage?.id === latest?.id && followup?.unmarkedResult;
    const fresh = last && Date.now() - Date.parse(last.created) < 10 * 60_000;
    const focus =
      bound.length === 1
        ? bound[0]
        : followup && !possibleLegacyQuestion ? followup.goal : !b.replyTo &&
            fresh &&
            (last.kind === "ack" || last.kind === "directory") &&
            refs(last.id).length === 1
          ? refs(last.id)[0]
          : "";
    const instant = new Date();
    // Accept a replacement path only from an explicit reply to its notice.
    // Model output cannot choose a new filesystem location.
    const newLocation =
      reply?.kind === "directory" &&
      /^(?:请)?(?:改用|确认新位置(?:为|是)?)\s*[:：]?\s*(\/[^\n]+)$/.exec(
        b.text,
      );
    if (newLocation && reply)
      return this.resolveDirectory(reply.id, newLocation[1].trim(), b);
    let directoryChoices: Row[] = [];
    const continueRequest = /^continue task[.!]?$/i.test(text) || /^(?:请|那就|现在)?(?:(?:原)?目录(?:已恢复|恢复了)[，, ]*)?(?:继续(?:(?:原|这个|这项)?(?:任务|委托)|执行|工作|吧)?|接着做)[。！!\s]*$/.test(text) ||
      (!b.images?.length && bound.length === 1 && describesSelectedRun(text,goals));
    const restoreRequest = !b.images?.length && directRestore(text);
    if ((continueRequest || restoreRequest) && bound.length < 2) {
      if (reply?.kind === "directory")
        return this.resolveDirectory(reply.id, undefined, b);
      // A directed reply or a recent exchange about one goal has a known
      // target. With several outstanding notices, a bare “continue” needs a name.
      const recentTargets =
        fresh && last.kind !== "directory" ? refs(last.id) : [];
      const targets =
        b.replyTo || b.focus
          ? bound
          : recentTargets.length === 1
            ? recentTargets
            : null;
      const candidates = goals.filter(
        (g) => g.state === "active" && (!targets || targets.includes(g.id)),
      );
      directoryChoices = candidates.filter((g) => g.directoryNotice);
      if (directoryChoices.length === 1)
        return this.resolveDirectory(
          directoryChoices[0].directoryNotice,
          undefined,
          b,
        );
      if (!directoryChoices.length && !targets && fresh && last.kind === "directory")
        return this.resolveDirectory(last.id, undefined, b);
    }
    const quickProgress = text === "How is everything going?";
    const generic =
      /^(?:那|现在|目前|最近|都|总体|全部|这些委托|进度|任务|我的委托|请问|了|呢|的|如何|情况|怎么样|到哪一步|安排好了吗|进展|有什么|怎样|[？?！!。\s])+$/;
    const statusTitle = text
      .replace(
        /(?:现在|目前|最近|请问|那个|那项|这项|的)?(?:进度(怎么样|如何)?|进展(怎么样|如何)?|怎么样|安排好了[吗么]|做到哪一步)(了|呢)?[？?。\s]*$/,
        "",
      )
      .trim();
    const named =
      statusTitle &&
      statusTitle !== text &&
      !/[，,；;。！？\n]/.test(statusTitle) &&
      goals.filter(
        (g) =>
          g.title.includes(statusTitle) ||
          (/^(?:GitHub\s*)?热榜$/i.test(statusTitle) &&
            /GitHub.*Trending|热榜/i.test(g.title)),
      );
    const freshRequest = !reply && !b.focus && (!followup || possibleLegacyQuestion);
    const canPlanTeam = freshRequest && !selection && !followup && !b.images?.length && !intake;
    // Keep a narrow fallback for routes that omit the intent flag when
    // project filtering removed all team candidates. Never grant access here.
    const directTeam = /^(?:(?:请|帮我|麻烦|请帮我)?(?:组织|安排|让|交给|请)(?:一个|整个)?(?:研发|开发|工程|产品|测试|设计)?团队(?!的|成员|负责人)|(?:请|帮我)?组队(?:来|做|开发|完成|分析|评审)|(?:please )?(?:ask|use|assemble) (?:the |a )?(?:engineering |development )?team to\b)/iu.test(text.trim()) &&
      !/不要组队|不需要组队|不用组队|不必组队|无需组队|单独完成|[?？]$/u.test(text.trim());
    let needsTeam = canPlanTeam && directTeam;
    let fileRouting: ReturnType<typeof projectFileRouting> | undefined;
    let requiredReview: string | undefined;
    let confirmedDocument: Intent | undefined;
    const oneTimeChoice = freshRequest && declinesProjectLearning(text);
    const observeChoices = freshRequest && !oneTimeChoice && this.s.config().memoryMode !== "off" &&
      !!db.one("SELECT 1 FROM authorized_projects LIMIT 1");
    const control = bound.length === 1 && !followup && !b.images?.length ? selectedControl(text) : undefined;
    const statusScope = b.images?.length ? undefined : directStatus(text);
    let actions: Intent[];
    let pendingControl: { type: string; workload?: Intent["workload"]; choices: string[] } | undefined;
    if (material?.kind === "complete" && intake)
      actions = [{type:"work",target:"",text:intake.request,project:material.project,workload:material.workload,at:"",cadence:"once",notify:"always"}];
    else if (alreadySelected && (choice || goals.some(g => sameName(g.title, text))))
      actions = [{type:"talk",target:"",text:say("This clarification was already answered. Check the latest message."),at:"",cadence:"once",notify:"always"}];
    else if (selection && controlQuestion && originalType && choice && answerName && !b.images?.length)
      actions = [{ type: originalType, target: choice.id, targetMention: answerName, text: controlQuestion.request,
        workload: originalWorkload, at: "", cadence: "once", notify: "always" }];
    else if (selection && controlQuestion && !choice && answerName && !b.images?.length &&
      (answerMatches.length || matchingGoalNames(goals, answerName).length))
      actions = [{ type: "clarify", target: "", text: selection.body, at: "", cadence: "once", notify: "always" }];
    else if (directoryChoices.length > 1)
      actions = [
        {
          type: "clarify",
          target: "",
          at: "",
          cadence: "once",
          notify: "always",
          text: say("These assignments are waiting for their folders: {0}. Reply to the notice for the assignment you want to resume.", directoryChoices.map((h) => say("“{0}”", h.title)).join(say(", "))),
        },
      ];
    else if ((continueRequest || restoreRequest) && !followup && !selection) {
      const available = goals.filter(g => g.state === "active" || g.state === "paused");
      const target = focus || (!b.replyTo && available.length === 1 ? available[0].id : "");
      actions = [{
        type: !target ? "clarify" : restoreRequest ? "resume" : "continue",
        target,
        text: target ? text : say("Which assignment should resume? Reply to its message."),
        at: "",
        cadence: "once",
        notify: "always",
      }];
    } else if (control) {
      actions = [{ type: control, target: bound[0], text, at: "", cadence: "once", notify: "always" }];
    } else if (websiteReport && !followup && !selection && (!intake || repeatsReport || material?.kind === "unrelated")) {
      actions = [websiteReport];
    } else if (statusScope) {
      actions = [{
        type: "status", target: "", text: "", at: "", cadence: "once", notify: "always",
        statusReading: { scope: statusScope, mentions: [] },
      }];
    } else if (named && named.length === 1)
      actions = [
        {
          type: "status",
          target: named[0].id,
          text: "",
          at: "",
          cadence: "once",
          notify: "always",
        },
      ];
    else if (
      quickProgress || generic.test(text) &&
      /怎么样|进度|进展|到哪一步|安排好了吗|情况|如何/.test(text)
    )
      actions = [
        {
          type: "status",
          target: quickProgress || /都|总体|全部/.test(text) ? "" : focus,
          text: "",
          at: "",
          cadence: "once",
          notify: "always",
        },
      ];
    else if (
      !bound.length &&
      goals.filter((g) => g.state === "active").length > 1 &&
      /^(?:把那个|先|把它|请)?(?:停一下|暂停|停了|停掉)[吧了。！!]*$/.test(text)
    )
      actions = [
        {
          type: "clarify",
          text: say("Which assignment should pause? Give its name."),
          target: "",
          at: "",
          cadence: "once",
          notify: "always",
        },
      ];
    else {
      const modelFocus = selectionQuestion || (followup && !bound.length) ? "" : focus;
      const catalog = routingCatalog(goals, text, bound, modelFocus);
      const directory = routingProjects(db, text);
      const visible = new Set(catalog.goals.map(g => g.id));
      const subject = !bound.length ? memorySubject(db, text, this.s.config().memoryMode) : undefined;
      const quoted = !alreadySelected && !separateFromProject ? reply : undefined;
      const history = selectionQuestion || selectedProject || separateFromProject ? []
        : quoted ? replyAncestors(db, quoted) : recent;
      const bots = routingBots(db).filter(bot =>
        !selectedProject || b.teamProjectOnly || canUseProject(db, bot.id, selectedProject.id));
      if (selectedProject && canPlanTeam && bots.length >= 2)
        requiredReview = pinnedReview(db,selectedProject.id,text);
      const outputs = selectedProject && canPlanTeam ? requestedOutputs(text) : [];
      if (selectedProject && (requiredReview || outputs.length))
        fileRouting = projectFileRouting(db, selectedProject, !!b.teamProjectOnly, bots,
          !requiredReview && !needsTeam ? {text,outputs} : undefined);
      const office = selectedProject && !requiredReview && officeRequest(db,selectedProject.id,text,outputs);
      const {id:mainId,role,memory}=mainBot(db);
      const connectorEvents=recentEvents(db,mainId,text);
      const notes=[memory,skillInstructions(db,mainId)].filter(Boolean).join("\n");
      const routing: Parameters<Interpret>[0] = {
        ...(connectorEvents ? {connectorEvents}:{}),
        ...(role || notes ? {mainBot:{role,notes}}:{}),
        ...(requiredReview ? {requireProjectReview:true} : {}),
        ...(office ? {officeDelivery:true} : {}),
        ...(fileRouting ? {mainFileAccess:fileRouting.mainFileAccess} : {}),
        ...(fileRouting?.projectWriter ? {projectWriter:fileRouting.projectWriter} : {}),
        ...(bots.length ? {bots:bots.map(({id,name,role})=>({id,name,role,
          ...(fileRouting ? {fileAccess:fileRouting.access.get(id)} : {})}))} : {}),
        ...(bots.length >= 2 && canPlanTeam ? {allowTeam:true} : {}),
        text,
        goals: catalog.goals.map(({ id, title, state }) => ({
          id, title, state,
          ...(bound.length === 1 && bound[0] === id ? { addressedByUser: true } : {}),
        })),
        ...(catalog.shortened ? { limitedGoalCatalog: true } : {}),
        projects: directory.projects,
        ...(selectedProject ? {selectedProject:selectedProject.name} : {}),
        ...(directory.shortened ? {limitedProjectCatalog: true} : {}),
        ...(subject ? { identifySubject: subject } : {}),
        ...(observeChoices ? {observeProjectChoice:true} : {}),
        ...(oneTimeChoice ? {oneTimeProjectChoice:true} : {}),
        ...(b.images?.length ? { attachedImages: b.images.length } : {}),
        replyTargets: bound.filter(id => visible.has(id)),
        recentFocus: modelFocus,
        ...(selection ? { targetQuestion: selection.body } : {}),
        replyText: quoted ? (followup?.clarification?.question ?? followup?.question ?? quoted.body.slice(0, maxQuotedText)) : null,
        followup: followup && {
          ...followup,
          clarification: followup.clarification && {
            request: followup.clarification.request,
            question: followup.clarification.question,
            ...(followup.clarification.plan ? { plan: true } : {}),
          },
          addressedBy: reply ? "reply" : b.focus ? "selected_assignment" : "previous_message",
        },
        recent: history.map((m) => ({
          role: m.role,
          kind: m.kind,
          text: m.body,
          goals: refs(m.id).filter(id => visible.has(id)),
          time: m.created,
        })),
        localTime: instant.toString(),
      };
      const meter = execMeter(db, null);
      actions = await this.routeWithReply(routing, meter);
      const planned = actions.length === 1 ? actions[0] : undefined;
      if (canPlanTeam && actions.some(a=>a.type==="work" && a.teamRequested)) needsTeam = true;
      const team = planned?.team ?? [];
      const pair = office && routing.allowTeam && documentPair(planned,true);
      if (pair && pair.every(id=>bots.some(bot=>bot.id===id))) {
        // Ask at most once, never accept new instructions or a new roster.
        const again = await this.route({...routing,confirmDocumentWork:pair},meter);
        const checked = again.length===1 && documentPair(again[0],false);
        if (checked && checked.every((id,i)=>id===pair[i])) confirmedDocument=planned;
      }
      const missingReview = !!requiredReview && !hasReview(team);
      if (routing.allowTeam && planned?.type === "work" && (team.length || needsTeam || b.teamProjectOnly || missingReview) &&
          planned.cadence === "once" && !planned.target && (!planned.botId || missingReview) && !planned.at &&
          (missingReview || team.length < 2 || new Set(team.map(t => t.botId)).size !== team.length) &&
          team.every(t => bots.some(bot => bot.id === t.botId))) {
        // Correct only the proposed team, never accept another action or change
        // the assignment or selected project during a planning retry.
        const corrected = await this.route({ ...routing, repairTeam: true }, meter);
        const next = corrected.length === 1 ? corrected[0] : undefined;
        if (next?.type === "work" && next.team?.length && !next.target && !next.botId &&
            !next.at && next.cadence === "once" &&
            (!planned.botId || next.team.some(t=>t.botId===planned.botId && t.development && !t.readOnly)) &&
            next.team.every(t => bots.some(bot => bot.id === t.botId))) {
          const readOnly = team.length > 0 && team.every(t => t.readOnly);
          actions = [{ ...planned, botId:"", team: next.team.map(step =>
            readOnly || team.some(t => t.botId === step.botId && t.readOnly)
              ? { ...step, readOnly: true } : step) }];
        }
      }
      if (freshRequest && !selection && !followup && !b.images?.length && actions.length === 1 &&
          ["talk","continue","rerun"].includes(actions[0].type) && requestsNextRecordBatch(text)) {
        try {
          const relation = await this.readBatchRepeat(text,"",meter);
          if (relation === "new_work") {
            const fresh = await this.routeWithReply({...routing, confirmedNewBatch:true, goals:[], recent:[], recentFocus:"", replyText:null},meter);
            actions = fresh.length === 1 && (fresh[0].type === "work" || fresh[0].type === "clarify")
              ? fresh : [{type:"clarify",target:"",text:say("Should I start a new assignment for this batch, or repeat the previous one?"),at:"",cadence:"once",notify:"always"}];
          } else if (relation === "unclear" && actions[0].type !== "talk") {
            actions = [{type:"clarify",target:"",text:say("Should I start a new assignment for this batch, or repeat the previous one?"),at:"",cadence:"once",notify:"always"}];
          }
        } catch (err) {
          if (!(err instanceof Problem && err.statusCode === 503) || actions[0].type !== "talk") throw err;
        }
      }
      const possibleRepeat = !bound.length && !selection && !followup && actions.length === 1 && actions[0].type === "rerun" &&
        /第[零〇一二两三四五六七八九十百千万\d]+(?:批|期)|\b(?:batch|lot)[\s#-]+\d/iu.test(text)
        ? goals.find(g => g.id === actions[0].target) : undefined;
      if (possibleRepeat) {
        const relation = await this.readBatchRepeat(text, possibleRepeat.title, meter);
        if (relation === "new_work") {
          actions = await this.routeWithReply({...routing, goals:[], recent:[], recentFocus:"", replyText:null}, meter);
        }
        if (relation === "unclear" || (relation === "new_work" && (!actions.length || !actions.every(a => ["work","clarify","talk"].includes(a.type))))) {
          actions = [{type:"clarify",target:"",text:say("Should I start a new assignment for this batch, or repeat the previous one?"),at:"",cadence:"once",notify:"always"}];
        }
      }
      // A model UUID cannot disambiguate a literal name shared by several
      // assignments. Check both sides of the asynchronous interpretation.
      const single = goals.length > 1 && !followup && !selection && !b.images?.length && actions.length === 1 && !actions[0].clause
        ? actions[0] : undefined;
      const explicit = single && requestedControl(text, single, goals, bound, modelFocus);
      if (explicit) {
        const original = matchingGoalNames(goals, explicit.name);
        const current = matchingGoalNames(db.all("SELECT id,title FROM public_goals"), explicit.name);
        const picked = bound.length === 1 && current.find(g => g.id === bound[0]);
        if (picked && original.some(g => g.id === picked.id)) {
          actions = [{ ...actions[0], type: explicit.type, target: picked.id }];
        } else if (current.length === 1 && original.length === 1 && current[0].id === original[0].id) {
          actions = [{ ...actions[0], type: explicit.type, target: current[0].id, targetMention: explicit.name, clause: text }];
        } else {
          pendingControl = {type: explicit.type, workload: single?.workload, choices: current.map(g => g.id)};
          const names = [...new Set(current.map(g => g.title))].slice(0, 5).map(name => "“" + name + "”");
          const question = current.length > 1
            ? say("Which assignment do you mean by “{0}”? Matching titles include {1}. Give the full title or reply to the assignment’s own message.", explicit.name, names.join(", "))
            : say("Which assignment do you mean? Give its name or reply to its message.");
          actions = [{ ...actions[0], type: "clarify", text: question, target: "" }];
        }
      }
      if (controlQuestion && !choice && !namedLifecycleRequest(text) && actions.some(a => isLifecycleOperation(a.type))) {
        actions = [{ type: "clarify", target: "", text: selectionQuestion!.body, at: "", cadence: "once", notify: "always" }];
      }
      if (actions.some(a => directedActions.has(a.type))) {
        const current = db.all("SELECT id,title,state FROM public_goals");
        for (const a of actions) {
          if (!directedActions.has(a.type)) continue;
          const scoped = !!a.clause || !!selection;
          const source = a.clause ?? text;
          // A side action carries a verbatim target name. A guessed or spliced
          // model UUID cannot override an unambiguous name in the user's clause.
          if (scoped && !a.targetMention) {
            const exact = goals.filter(g => namedControl(source,[{id:g.id,title:g.title,state:g.state}]));
            if (exact.length === 1) a.targetMention = exact[0].title;
          }
          const token = scoped ? a.targetMention?.trim() : a.target;
          if (!token && !a.target && a.type === "status") continue;
          const args = [visible, scoped || catalog.shortened, token || "", source,
            scoped ? [] : bound, scoped ? "" : modelFocus] as const;
          const prior = resolveCatalogTarget(goals, ...args);
          const next = resolveCatalogTarget(current, ...args);
          // A bare answer to a target question carries no new control verb.
          // If it was interpreted as a different real assignment, leave the
          // existing question open rather than performing either operation.
          const contradictory = selection && !a.clause && a.target !== prior &&
            goals.some(g => g.id === a.target);
          if (prior && prior === next && !contradictory) a.target = next;
          else {
            a.type = "clarify";
            a.target = "";
            a.text = say("Which assignment do you mean? Give its name or reply to its message.");
          }
        }
      }
    }
    const intakeAction = actions.length === 1 ? actions[0] : undefined;
    if (freshRequest && !intake && !selection && !followup && intakeAction &&
        ["work","clarify","talk"].includes(intakeAction.type) && mentionsMaterialHandoff(text)) {
      try {
        const timing = await this.readMaterialTiming(text,b.images?.length ?? 0,execMeter(db,null),intakeAction);
        if (timing?.type === "work" && intakeAction.type === "work") {
          if (intakeAction.workload !== "deep") intakeAction.workload = timing.workload;
        } else if (timing) actions = [timing];
      } catch (e) {
        // Keep a usable question when the optional second reading is offline.
        if (intakeAction.type === "work" || !(e instanceof Problem) || e.statusCode !== 503) throw e;
      }
    }
    if (actions.some(a => a.type === "supply_image")) {
      const selected = actions[0];
      if (actions.length !== 1 || !b.images?.length || bound.length !== 1 || selected.target !== bound[0] ||
        (b.focus && b.focus !== selected.target))
        throw new Problem(say("Select the assignment that should receive the images."));
      return this.receiveMedia(b, text, reply);
    }
    const readings = new Map<Intent, string[]>();
    for (const a of actions) {
      if (a.type !== "status" || !a.statusReading) continue;
      const targets = statusTargets(
        a.statusReading, a.clause ?? text,
        goals.map(({id, title, state}) => ({id, title, state})),
        a.clause ? [] : bound, a.clause ? "" : focus,
      );
      if (targets) readings.set(a, targets);
      else {
        a.type = "clarify";
        a.text = say("Which assignment do you mean? Give its name or reply to its message.");
      }
    }
    let awaitingProject: Intent | undefined;
    const only = actions.length === 1 ? actions[0] : undefined;
    const scopedQuestion = actions.find(a => a.type === "clarify" && a.clause && text.includes(a.clause));
    const projectQuestion = scopedQuestion ?? (freshRequest && !reply && !followup && !selection &&
      only && (only.type === "clarify" || only.type === "talk") ? only : undefined);
    const projectSource = projectQuestion?.clause ?? text;
    if (projectQuestion && couldAskForWorkingProject(projectSource, projectQuestion.text)) {
      try {
        const recovered = await this.parseProjectIntake(projectSource, projectQuestion.text, instant, execMeter(db,null));
        if (recovered) {
          const replacement = {...recovered, clause:projectQuestion.clause};
          actions = actions.map(a => a === projectQuestion ? replacement : a);
          awaitingProject = replacement;
        }
      } catch (e) {
        // The first interpretation already produced a useful question. A
        // later project reply can recover it if the optional check is offline.
        if (!(e instanceof Problem) || e.statusCode !== 503) throw e;
      }
    }
    if (needsTeam && actions.some(a=>a.type==="work" && !a.team?.length)) {
      const members = routingBots(db);
      if (selectedProject && !b.teamProjectOnly && members.length >= 2 &&
          members.filter(bot=>canUseProject(db,bot.id,selectedProject.id)).length<2)
        throw new Problem(say("Too few Bots can use this project. No work started. Check Bot folders or select this project for the team once."));
      if (members.length<2)
        throw new Problem(say("Enable automatic assignment for at least two Bots. No work started."));
      throw new Problem(say("Invalid team plan. Choose distinct Bots and a final step."));
    }
    if (b.teamProjectOnly && (!selectedProject || !actions.some(a => a.team?.length)))
      throw new Problem(say("Ask for a team assignment to use this project once."));
    if (actions.some(a => a.team?.length) &&
        (!canPlanTeam || actions.length !== 1 || actions[0].type !== "work" ||
          actions[0].at || actions[0].cadence !== "once" || actions[0].botId || actions[0].target))
      throw new Problem(say("Only new, immediate assignments can use automatic teams."));
    if (b.images?.length) {
      const jobs = actions.filter(a => a.type === "work");
      if (jobs.length > 1 || (jobs.length && actions.some(a => a.clause && a.type !== "work"))) throw new Problem(say("Select the assignment that should receive the images."));
      if (actions.length === 1 && jobs.length && material?.kind !== "complete") actions = [{ ...jobs[0], text }];
    }
    if (selectedProject && !actions.every(a => ["work","talk","clarify"].includes(a.type)))
      throw new Problem(say("Describe the work to perform in the selected project."));
    if (observeChoices && !selectedProject && actions.length === 1)
      await this.reuseInvestigationLabel(actions[0], text);
    // Capture worker input before clarifying or dropping any actions. Project
    // selection and memory matching still use the action's own interpretation.
    const briefs = new Map<Intent, AcceptedBrief>();
    for (const a of actions) {
      if (a.type !== "work") continue;
      if (a.team?.length) {
        briefs.set(a, { request: text });
      } else if (material?.kind === "complete" && intake) {
        briefs.set(a,{request:intake.request, clarification:text});
      } else if (a.clause) {
        const sameClause = actions.filter(other => other.clause === a.clause);
        if (sameClause.length === 1 && text.includes(a.clause))
          briefs.set(a, { request: a.clause });
      } else if (actions.length === 1) {
        if (followup?.clarification && a.target === followup.goal) {
          briefs.set(a, { request: followup.clarification.request, clarification: text });
        } else if (selectedProject || a === awaitingProject || followup || b.images?.length || separateFromProject || (!reply && !b.focus && latest?.kind !== "question")) {
          briefs.set(a, { request: text });
        }
      }
    }
    const supplements = actions.filter(
      (a) =>
        a.type === "supply" ||
        a.type === "supply_partial" ||
        a.type === "revise",
    );
    if (
      supplements.length &&
      (!followup ||
        supplements.length !== 1 ||
        (actions.length > 1 &&
          actions.some((a) => !a.clause || !text.includes(a.clause))) ||
        supplements[0].target !== followup.goal ||
        (supplements[0].type === "supply_partial" &&
          !supplements[0].text.trim()))
    )
      throw new Problem(
        say("Reply to the original question to link this information."),
      );
    // A clarifying question supersedes proposed side effects.
    const clarify = actions.find((a) => a.type === "clarify");
    let otherQuestion: Intent | undefined;
    const requestClarification = (question: Intent) => {
      if (
        supplements[0]?.clause &&
        question.clause &&
        supplements[0].clause !== question.clause
      ) {
        actions = supplements;
        otherQuestion = question;
      } else actions = [question];
    };
    if (clarify) requestClarification(clarify);
    // A read-only inquiry and an explicitly named control can concern either
    // assignment. A worker revision still cannot control its own goal as a side effect.
    const pairedWithProgress = actions.length === 2 && actions.some(a => readings.has(a));
    const targetsGoal = (a: Intent) =>
      [
        "pause",
        "stop",
        "resume",
        "continue",
        "preference",
        "rerun",
        "reschedule",
      ].includes(a.type) ||
      (a.type === "status" && !!a.target);
    for (const a of actions) {
      const mention = a.targetMention?.trim();
      const nameSource = a.clause ?? (selection ? text : "");
      const withinOptions = selection && controlQuestion && offeredIds.size;
      const namedTargets = mention && mentions(nameSource, mention)
        ? matchingGoalNames(withinOptions ? options : goals, mention, withinOptions ? 1 : 2) : [];
      if (
        targetsGoal(a) &&
        (!a.target ||
          (a.clause && a.target === followup?.goal && !pairedWithProgress) ||
          !goals.some((g) => g.id === a.target) ||
          (a.clause || selection
            ? namedTargets.length !== 1 || namedTargets[0].id !== a.target
            : bound.length && !bound.includes(a.target)))
      ) {
        requestClarification({
          ...a,
          type: "clarify",
          text: say(
            "Which assignment do you mean? Give its name or reply to its message.",
          ),
        });
        break;
      }
    }
    const links: string[] = [],
      answers: string[] = [],
      interrupts: Row[] = [];
    db.tx(() => {
      const resolveSelection = selection && actions.some(targetsGoal);
      if (resolveSelection && db.one("SELECT id FROM main_messages WHERE origin=?", receipt))
        throw new Problem(say("This clarification was already answered. Check the latest message."), 409);
      const usedProjects: {match: ProjectMatch; goal: string}[] = [];
      let remaining: string | undefined;
      const user = post(
        db,
        "user",
        "message",
        text,
        [],
        "in:" + b.key,
        b.replyTo || null,
        b.key,
        b.focus ?? null,
      );
      if (b.images?.length) attachImages(db, user, b.images);
      if (selectedProject) db.run("UPDATE main_messages SET project_id=? WHERE id=?",selectedProject.id,user);
      if (material?.kind === "complete" && intake) {
        if (db.one("SELECT 1 FROM main_intake_answers WHERE question_id=?",intake.question))
          throw new Problem(say("This clarification was already answered. Check the latest message."),409);
        db.run("INSERT INTO main_intake_answers VALUES(?,?,?,NULL,'complete')",intake.question,intake.original,user);
      }
      if (followup?.clarification && actions.some(a =>
        a.type === "supply" || a.type === "supply_partial" || a.type === "revise" ||
        (a.type === "work" && a.target === followup.goal) ||
        (a.type === "clarify_followup" && a.discussionPlan !== "held" && a.target === followup.goal))) {
        resolveFollowupClarification(db, followup, user);
      }
      for (const planned of actions) {
        const brief = briefs.get(planned);
        const a = brief && !planned.text.trim() ? { ...planned, text: brief.request } : planned;
        if (a.type === "supply" || a.type === "supply_partial" || a.type === "revise") {
          const target = followup!;
          links.push(target.goal);
          const missing = a.type === "supply_partial" ? redact(a.text.trim()) : undefined;
          const revised = a.type === "revise";
          const acceptedPlan = a.discussionPlan === "accepted" && target.clarification?.plan
            ? say("Agreed approach: {0}\nUser confirmation: {1}", target.clarification.question, a.clause ?? text)
            : a.clause;
          if (!answerFollowup(db, target, user, a.clause ?? text, { missing, revised, clause: acceptedPlan }))
            answers.push(say("The original question can no longer accept information. ") + progress(db, this.s.goal(target.goal)));
          else if (missing) remaining = missing;
          else if (revised)
            answers.push(this.s.run(target.run).finished ? say("The assignment is queued to continue with your revised requirements.") : say("The assignment will continue with your revised requirements after the active run."));
          else
            answers.push(this.s.run(target.run).finished ? say("Information received. The assignment is queued to resume.") : say("Information received. The assignment will resume after the active run."));
          continue;
        }
        if (a.type === "clarify_followup" && followup && a.target === followup.goal) {
          askFollowupClarification(db, followup, user, redact(a.text), a.discussionPlan);
          continue;
        }
        if (a.type === "talk" || a.type === "clarify") {
          answers.push(a.text);
          continue;
        }
        if (a.type === "status") {
          const readTargets = readings.get(a);
          const targets = readTargets ?? (a.target ? [a.target]
            : !a.clause && bound.length ? bound
            : goals.filter(g => !["completed", "archived"].includes(g.state)).map(g => g.id));
          const ids = readTargets !== undefined || targets.length ? targets : goals.slice(0, 5).map(g => g.id);
          answers.push(ids.map(id => progress(db, this.s.goal(id))).join("\n\n") || say("No assignments yet."));
          links.push(...ids);
          continue;
        }
        if (["work", "reminder", "trending"].includes(a.type)) {
          if (!a.text.trim()) throw new Problem(say("An assignment needs a description."));
          if (a.type === "work" && a.notify === "changes")
            throw new Problem(
              say("Change-only reports are supported for GitHub Trending. Other assignments can deliver on a schedule."),
            );
          const modelProject = a.type === "work" ? a.project?.trim() : "";
          const ownSource = a.type === "work" ? a.clause ?? brief?.request ??
            projectSourceForAction(text, a.text, actions.filter(other => other !== planned).map(other => other.text)) : "";
          const evidence = a.projectEvidence?.trim();
          const unplaced = a.type === "work" && !ownSource && !modelProject && evidence && text.includes(evidence);
          const declared = declaredAssignmentProject(ownSource, modelProject, evidence);
          const name = declared?.kind === "named" ? declared.name : "";
          const needsChoice = declared?.kind === "choose" || (!declared && (planned === awaitingProject || unplaced));
          const needsProject = needsChoice || declared?.kind === "current" || genericProjectLabel(modelProject ?? "");
          const hint = name || (needsProject ? "?" : modelProject || (readsLocalRecords(ownSource) ? "?" : ""));
          const mode = this.s.config().memoryMode;
          const source = ownSource || a.clause || text;
          const records = a.type === "work" && (!bound.length || a.clause) ? matchingMemories(db,source,a.text,mode,a.subject,!!brief) : [];
          const projects = hint ? db.projects() : [];
          let remembered;
          if (hint && !needsChoice && !selectedProject && mode !== "off") {
            const scope = observeChoices && actions.length === 1 && a.type === "work"
              ? investigationScope(a.investigation, source) : undefined;
            const rules = [...records, ...investigationProjects(db, scope, source)];
            const activitySource = a.type === "work" && freshRequest ? ownSource : "";
            remembered = rememberedFolder(withAccountLogProjects(db, activitySource, rules), projects, source, hint);
          }
          let project: Row | undefined = selectedProject;
          const useDefault = hint==="?" && !needsChoice && a.type==="work" && !a.botId && !remembered &&
            (a.team?.length
              ? a.team.every(step => botFolders(db,step.botId).length)
              : db.one("SELECT 1 FROM bot_folders JOIN main_bot USING(bot_id)"));
          if (!project && hint && !useDefault) {
            const matches = projects.filter((p) => sameName(p.name, hint));
            // A project can have a display name different from its folder.
            // Accept the folder name only for an unambiguous, shared default.
            if (!matches.length && a.team?.length && !needsChoice && !remembered) {
              const folders = projects.filter(p => sameName(basename(p.path), hint));
              if (folders.length === 1 &&
                  a.team.every(step => botFolders(db, step.botId)[0]?.id === folders[0].id))
                matches.push(folders[0]);
            }
            if (
              matches.length === 1 &&
              matches[0].enabled &&
              mentions(source, hint) &&
              (mentions(a.text, hint) || sameName(name, hint))
            ) {
              project = matches[0];
              remembered = undefined;
            } else if (remembered && mode === "automatic") project = remembered.folder;
            else {
              when(a, instant);
              const question = remembered ? say("For “{0}”, your memory for “{1}” suggests “{2}”. Use this project or choose another.", a.text, remembered.subject, remembered.folder.name) :
                hint === "?" || matches.length > 1
                  ? say("Which project should I use for “{0}”?", a.text)
                  : matches.length === 1 && !matches[0].enabled
                    ? say("“{0}” is disabled. Re-enable it for “{1}”?", hint, a.text)
                    : say("For “{0}”, confirm which local project corresponds to “{1}”.", a.text, hint);
              const id = post(
                db,
                "assistant",
                "project",
                question,
                [],
                "project:" + uid(),
                user,
              );
              if (remembered) recordProjectMatch(db, id, remembered);
              saveProjectQuestion(db, id, user, {...a, project: remembered?.folder.name ?? hint,
                activity: observeChoices && actions.length === 1 && !remembered ? a.activity ?? "" : undefined}, brief, instant.toISOString());
              continue;
            }
          }
          const imageMessage = a.type === "work" && (material?.kind === "complete" || b.images?.length || (followup?.clarification && a.target === followup.goal))
            ? db.one("SELECT message_id FROM main_input_images WHERE message_id=? LIMIT 1", user)?.message_id : undefined;
          const immediate = a.type === "work" && !a.at && a.cadence === "once";
          if (immediate && requiredReview && (actions.length !== 1 || !hasReview(a.team ?? [])))
            throw reviewRequired();
          if (immediate && actions.length === 1) fileRouting?.verify(a);
          const confirmed = a === confirmedDocument && project &&
            !db.one("SELECT 1 FROM project_checks WHERE workspace_id=?",project.id);
          const plan = confirmed ? {...a,team:a.team?.map(s=>({...s,development:false}))} : a;
          const created = this.accept(plan, instant, project, imageMessage, brief, undefined, !!b.teamProjectOnly);
          if (immediate && requiredReview) verifyReview(db,created.goal,selectedProject!.id,requiredReview);
          links.push(created.goal);
          if (a.type === "work" && mode === "automatic") rememberAssignmentNotes(db,created.goal,records);
          if (remembered) usedProjects.push({match:remembered, goal:created.goal});
          answers.push(created.answer + (remembered ? say(" Used your saved project for “{0}”.",remembered.subject) : ""));
          continue;
        }
        const g = this.s.goal(a.target);
        links.push(g.id);
        const t = db.one("SELECT * FROM main_tasks WHERE goal_id=?", g.id);
        const restoring = a.type === "continue" || a.type === "resume";
        const controlText = a.clause ?? (controlQuestion && choice?.id === g.id ? controlQuestion.request : text);
        const scope = restoring ? explicitResumeScope(controlText) : undefined;
        if (scope === "schedule") a.type = "resume";
        if (
          g.state === "active" && scope !== "schedule" && (restoring || a.type === "rerun")
        ) {
          const atRequest = goals.find(
            (goal) => goal.id === g.id,
          )?.directoryNotice;
          const hold = atRequest
            ? db.must(
                "SELECT * FROM directory_holds WHERE notice_id=?",
                atRequest,
              )
            : pendingDirectory(db, g.id);
          if (hold) {
            if (hold.resolved_at) {
              answers.push(progress(db, g));
              continue;
            }
            try {
              answers.push(releaseDirectory(db, hold, user));
            } catch (e) {
              if (!(e instanceof Problem)) throw e;
              answers.push(progress(db, g));
            }
            continue;
          }
        }
        const run = restoring ? db.one(
          "SELECT id,status,thread_id FROM agent_runs WHERE goal_id=? ORDER BY created DESC,rowid DESC LIMIT 1", g.id,
        ) : undefined;
        const restoreInterrupted = a.type === "resume" && scope !== "schedule" && run?.status === "interrupted" &&
          (g.state === "active" || g.state === "paused") && (!t || t.mode === "work") &&
          (scope === "run" || (t ? t.cadence === "once" :
            !db.one("SELECT 1 FROM schedule_jobs WHERE goal_id=? AND kind='interval' AND state='enabled' LIMIT 1", g.id)));
        if (a.type === "continue" || restoreInterrupted) {
          if (g.state === "paused")
            db.run("UPDATE goals SET state='active',updated=? WHERE id=?", now(), g.id);
          const canContinue = (!t || t.mode === "work") && run?.status === "interrupted" &&
            db.one("SELECT 1 FROM dispatchable_goals WHERE id=?", g.id);
          if (canContinue && !run.thread_id) {
            answers.push(say("“{0}” has no thread from its interrupted run. You can start a new run.", g.title));
          } else if (canContinue && !db.one(
            "SELECT 1 FROM user_messages WHERE goal_id=? AND status IN ('queued','dispatching')", g.id,
          )) {
            db.run(
              "INSERT INTO user_messages(id,goal_id,scope,ref,content,created,status,source_run) VALUES(?,?,'goal',?,?,?,'queued',?)",
              uid(), g.id, g.id, controlText, now(), run.id,
            );
            answers.push(say("“{0}” is queued to resume its original thread.", g.title));
          } else {
            answers.push(progress(db, this.s.goal(g.id)));
          }
          continue;
        }
        if (a.type === "pause" || a.type === "stop" || a.type === "resume") {
          if (["archived", "completed"].includes(g.state))
            throw new Problem(say("This assignment has ended."));
          if (a.type === "resume" && g.state === "active") {
            answers.push(progress(db, g));
            continue;
          }
          db.run(
            "UPDATE goals SET state=?,updated=? WHERE id=?",
            a.type === "stop"
              ? "archived"
              : a.type === "pause"
                ? "paused"
                : "active",
            now(),
            g.id,
          );
          if (a.type === "stop") {
            for (const live of db.all(
              "SELECT id,goal_id FROM agent_runs WHERE (goal_id=? OR goal_id IN (SELECT goal_id FROM bot_tasks WHERE root=?)) AND finished IS NULL",
              g.id,g.id,
            )) {
              db.run("INSERT OR IGNORE INTO run_withdrawals(run_id) VALUES(?)", live.id);
              db.run("UPDATE inbox_items SET status='expired',version=version+1 WHERE run_id=? AND kind!='decision' AND status IN ('pending','deferred')", live.id);
              interrupts.push(live);
            }
            db.run(
              "UPDATE schedule_jobs SET state='disabled' WHERE goal_id=?",
              g.id,
            );
            db.run("UPDATE main_tasks SET next_at=NULL WHERE goal_id=?", g.id);
          }
          answers.push(
            say("{0}: {1} ", g.title, a.type === "pause" ? say("New runs paused.") : a.type === "stop" ? say("Future work and delivery stopped.") : say("Resumed.")) + (a.type === "stop" && interrupts.some(r => r.goal_id === g.id)
              ? say("Waiting for the worker to confirm that the current run has stopped.") : ""),
          );
        } else if (a.type === "preference") {
          const prefs: string[] = JSON.parse(g.constraints_json);
          if (!prefs.includes(a.text)) {
            if (prefs.length >= 30) throw new Problem(say("Too many assignment instructions."));
            prefs.push(redact(a.text));
          }
          db.run(
            "UPDATE goals SET constraints_json=?,updated=? WHERE id=?",
            JSON.stringify(prefs),
            now(),
            g.id,
          );
          answers.push(
            say("Saved new instructions for “{0}”: {1}. They apply to the next run.", g.title, a.text),
          );
        } else if (a.type === "reschedule") {
          if (!t || g.state !== "active")
            throw new Problem(say("Open the assignment details to change its schedule."));
          const { next, clock, secondClock } = when(a, instant);
          db.run(
            "UPDATE main_tasks SET next_at=?,clock=?,second_clock=?,cadence=? WHERE goal_id=?",
            next,
            clock,
            secondClock,
            a.cadence,
            g.id,
          );
          const times = secondClock ? say(" (daily at {0} and {1})", clock, secondClock) : "";
          answers.push(say("Updated “{0}”. Next run: {1}.", g.title, stamp(next!) + times));
        } else if (a.type === "rerun") {
          if (g.state !== "active" || t?.mode === "reminder")
            throw new Problem(say("This assignment cannot be rerun now."));
          if (
            t?.mode !== "trending" &&
            !db.must(
              "SELECT enabled FROM workspaces WHERE id=?",
              g.workspace_id,
            ).enabled
          ) {
            answers.push(
              say("The project for “{0}” is disabled. Re-enable it in Authorized projects before continuing.", g.title),
            );
            continue;
          }
          if (t?.mode === "trending")
            db.run(
              "UPDATE main_tasks SET next_at=? WHERE goal_id=?",
              now(),
              g.id,
            );
          else
            db.run(
              "INSERT INTO user_messages(id,goal_id,scope,ref,content,created,status,workload) VALUES(?,?,'goal',?,?,?,'queued',?)",
              uid(),
              g.id,
              g.id,
              redact(a.text || text),
              now(),
              a.workload ?? null,
            );
          answers.push(say("Queued “{0}” for another run.", g.title));
        }
      }
      for (const goal of new Set(links))
        db.run("INSERT INTO main_refs VALUES(?,?)", user, goal);
      if (material?.kind === "complete" && links.length === 1) linkMaterialAssignment(db,user,links[0]);
      const repeatSelection = selection && actions.length === 1 && actions[0].type === "clarify";
      if (answers.length) {
        const message = post(
          db,
          "assistant",
          actions.every((a) => a.type === "status")
            ? "status"
            : actions.some((a) => a.type === "clarify")
              ? "question"
              : "ack",
          repeatSelection ? selection.body : answers.join("\n\n"),
          pendingControl?.choices ?? (repeatSelection && controlQuestion ? offered : links),
          resolveSelection ? receipt : repeatSelection ? selection.origin.split(":")[0] + ":" + selectionKey + ":" + user
            : pendingControl ? ["control-question", user, pendingControl.type, pendingControl.workload].filter(Boolean).join(":") : "ack:" + user,
          user,
        );
        for (const {match,goal} of usedProjects) recordProjectMatch(db, message, match, goal);
      }
      if (otherQuestion)
        post(db,"assistant","question",say("For “{0}”: {1}",otherQuestion.clause!,otherQuestion.text),[],"additional-question:"+user,user);
      if (remaining && followup) askRemaining(db,followup,user,remaining);
    });
    for (const r of interrupts) void this.s.interruptWithdrawn(r.id);
    return { id: b.key };
  }
}
