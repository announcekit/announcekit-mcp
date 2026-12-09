/**
 * tools/index.ts — THE TOOL REGISTRY LIST.
 *
 * The only place you touch when adding a new tool (besides its own file):
 *   1) write the file under tools/ (export default defineTool({...}))
 *   2) import it here and add it to allTools
 *
 * Policy: the MCP server exposes NO delete operations — only read, create, and
 * update. Deletions are intentionally dashboard-only.
 */

import type { AnyToolDefinition } from "../core/tool.js";

// projects, workspace facts & labels
import listProjects from "./listProjects.js";
import getWorkspace from "./getWorkspace.js";
import listLabels from "./listLabels.js";
import saveLabel from "./saveLabel.js";

// widgets (name, modern texts and colours are writable; the rest is dashboard-only)
import listWidgets from "./listWidgets.js";
import getWidget from "./getWidget.js";
import updateWidget from "./updateWidget.js";

// post lifecycle (no deletes)
import listPosts from "./listPosts.js";
import getPost from "./getPost.js";
import createPost from "./createPost.js";
import updatePost from "./updatePost.js";
import publishPost from "./publishPost.js";
import schedulePost from "./schedulePost.js";
import updatePostLocale from "./updatePostLocale.js";
import prepareImageUpload from "./prepareImageUpload.js";
import duplicatePost from "./duplicatePost.js";
import archivePost from "./archivePost.js";
import unarchivePost from "./unarchivePost.js";

// in-app messages (drafts; going live is publish_post / schedule_post)
import createInAppMessage from "./createInAppMessage.js";
import updateInAppMessage from "./updateInAppMessage.js";

// NPS surveys (drafts; going live is publish_post / schedule_post) and their results
import createNpsSurvey from "./createNpsSurvey.js";
import updateNpsSurvey from "./updateNpsSurvey.js";
import listNpsAnswers from "./listNpsAnswers.js";

// post templates
import listPostTemplates from "./listPostTemplates.js";
import savePostTemplate from "./savePostTemplate.js";

// insight & stats
import getPostStats from "./getPostStats.js";
import getOverview from "./getOverview.js";
import getPostPerformance from "./getPostPerformance.js";
import getPostStatusSummary from "./getPostStatusSummary.js";
import listFeedback from "./listFeedback.js";
import listActivities from "./listActivities.js";
import listOpens from "./listOpens.js";
import getNps from "./getNps.js";

// audience & targeting
import listSegments from "./listSegments.js";
import listExternalUsers from "./listExternalUsers.js";
import getExternalUser from "./getExternalUser.js";
import importExternalUsers from "./importExternalUsers.js";
import saveSegment from "./saveSegment.js";

// feeds / portals
import listFeeds from "./listFeeds.js";
import getPortal from "./getPortal.js";

// feature requests (no deletes)
import listFeatureRequests from "./listFeatureRequests.js";
import getFeatureRequest from "./getFeatureRequest.js";
import createFeatureRequest from "./createFeatureRequest.js";
import updateFeatureRequest from "./updateFeatureRequest.js";
import commentFeatureRequest from "./commentFeatureRequest.js";
import replyFeatureRequest from "./replyFeatureRequest.js";
import mergeFeatureRequests from "./mergeFeatureRequests.js";

// roadmap (no deletes)
import listRoadmap from "./listRoadmap.js";
import createRoadmapItem from "./createRoadmapItem.js";
import updateRoadmapItem from "./updateRoadmapItem.js";
import createRoadmapStatus from "./createRoadmapStatus.js";

// knowledge base (no deletes)
import listKbFolders from "./listKbFolders.js";
import listArticles from "./listArticles.js";
import getArticle from "./getArticle.js";
import saveKbFolder from "./saveKbFolder.js";
import createArticle from "./createArticle.js";
import updateArticle from "./updateArticle.js";
import publishArticle from "./publishArticle.js";
import importArticles from "./importArticles.js";

export const allTools: AnyToolDefinition[] = [
  // projects, workspace facts & labels
  listProjects,
  getWorkspace,
  listLabels,
  saveLabel,
  // widgets
  listWidgets,
  getWidget,
  updateWidget,
  // post lifecycle
  listPosts,
  getPost,
  createPost,
  updatePost,
  publishPost,
  schedulePost,
  updatePostLocale,
  duplicatePost,
  archivePost,
  unarchivePost,
  prepareImageUpload,
  // in-app messages
  createInAppMessage,
  updateInAppMessage,
  // NPS surveys
  createNpsSurvey,
  updateNpsSurvey,
  // templates
  listPostTemplates,
  savePostTemplate,
  // insight
  getPostStats,
  getOverview,
  getPostPerformance,
  getPostStatusSummary,
  listFeedback,
  listActivities,
  listOpens,
  getNps,
  listNpsAnswers,
  // audience
  listSegments,
  listExternalUsers,
  getExternalUser,
  importExternalUsers,
  saveSegment,
  // feeds
  listFeeds,
  getPortal,
  // feature requests
  listFeatureRequests,
  getFeatureRequest,
  createFeatureRequest,
  updateFeatureRequest,
  commentFeatureRequest,
  replyFeatureRequest,
  mergeFeatureRequests,
  // roadmap
  listRoadmap,
  createRoadmapItem,
  updateRoadmapItem,
  createRoadmapStatus,
  // knowledge base
  listKbFolders,
  listArticles,
  getArticle,
  saveKbFolder,
  createArticle,
  updateArticle,
  publishArticle,
  importArticles,
];
