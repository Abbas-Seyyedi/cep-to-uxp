const PREMIERE = `Premiere Pro UXP API. Module: const ppro = require("premierepro");
Every method marked (async) returns a Promise and must be awaited. Only these methods are documented here.

Project
- ppro.Project.getActiveProject() (async) -> Project or null
- project.name, project.path, project.guid
- project.getActiveSequence() (async) -> Sequence or null
- project.setActiveSequence(sequence) (async)
- project.getSequences() (async) -> Sequence[]
- project.getRootItem() (async) -> FolderItem
- project.getInsertionBin() (async) -> ProjectItem
- project.importFiles(filePaths, suppressUI, targetBin, asNumberedStills) (async) -> boolean
- project.importSequences(projectPath, sequenceIds) (async) -> boolean
- project.createSequenceFromMedia(name, clipProjectItems, targetBin) (async)
- project.deleteSequence(sequence) (async) -> boolean
- project.save() (async)
- project.lockedAccess(() => { ... }) : synchronous callback. Create actions inside it.
- project.executeTransaction((compoundAction) => { compoundAction.addAction(action); }, "Undo label") : synchronous callback, returns boolean.
  Pattern for every edit:
    project.lockedAccess(() => {
      const action = trackItem.createSetNameAction("New name");
      project.executeTransaction((compound) => { compound.addAction(action); }, "Rename clip");
    });
  Await every value you need BEFORE entering lockedAccess. Do not use await inside lockedAccess or executeTransaction.

Project items
- ppro.FolderItem.cast(projectItem), ppro.ClipProjectItem.cast(projectItem), ppro.ProjectItem.cast(item)
- folderItem.getItems() (async) -> ProjectItem[]
- folderItem.createBinAction(name, makeUnique), createMoveItemAction(item, newParent), createRemoveItemAction(item), createRenameBinAction(name)
- projectItem.name, projectItem.type, projectItem.getId(), projectItem.getParentBin() (async), projectItem.createSetNameAction(name)
- clipProjectItem.getMediaFilePath() (async), isSequence() (async), getSequence() (async), getInPoint(mediaType) (async), getOutPoint(mediaType) (async), createSetInPointAction(tickTime), createSetOutPointAction(tickTime)

Sequence
- sequence.name, sequence.guid
- sequence.getVideoTrackCount() (async), sequence.getVideoTrack(index) (async) -> VideoTrack
- sequence.getAudioTrackCount() (async), sequence.getAudioTrack(index) (async) -> AudioTrack
- sequence.getSelection() (async) -> TrackItemSelection
- sequence.setSelection(trackItemSelection) : synchronous, returns boolean
- sequence.clearSelection() (async)
- sequence.getPlayerPosition() (async) -> TickTime, sequence.setPlayerPosition(tickTime) (async)
- sequence.getInPoint() (async), getOutPoint() (async), getEndTime() (async), getZeroPoint() (async)
- sequence.getSettings() (async), sequence.getFrameSize() (async), sequence.getTimebase() (async)
- sequence.getProjectItem() (async)
- sequence.createSubsequence(ignoreTrackTargeting) (async)

Tracks and clips
- track.name, track.id, track.getIndex() (async), track.isMuted() (async), track.setMute(bool) (async)
- track.getTrackItems(trackItemType, includeEmpty) (async) -> VideoClipTrackItem[] (trackItemType: 0 empty, 1 clip, 2 transition)
- trackItemSelection.getTrackItems() (async)
- ppro.TrackItemSelection.createEmptySelection((selection) => { selection.addItem(trackItem); }) : synchronous callback
- trackItem.getName() (async), getMatchName() (async), getStartTime() (async), getEndTime() (async), getDuration() (async)
- trackItem.getInPoint() (async), getOutPoint() (async), getTrackIndex() (async), getType() (async), getSpeed() (async)
- trackItem.getProjectItem() (async), getComponentChain() (async), getIsSelected() (async), isAdjustmentLayer() (async), isDisabled() (async)
- trackItem.createMoveAction(tickTime), createSetStartAction(tickTime), createSetEndAction(tickTime), createSetInPointAction(tickTime), createSetOutPointAction(tickTime), createSetNameAction(name), createSetDisabledAction(bool)

Editing the timeline
- const editor = ppro.SequenceEditor.getEditor(sequence)
- editor.createInsertProjectItemAction(projectItem, tickTime, videoTrackIndex, audioTrackIndex, limitShift)
- editor.createOverwriteItemAction(projectItem, tickTime, videoTrackIndex, audioTrackIndex)
- editor.createCloneTrackItemAction(trackItem, timeOffset, videoTrackOffset, audioTrackOffset, alignToVideo, isInsert)
- editor.createRemoveItemsAction(trackItemSelection, ripple, mediaType, shiftOverlapping)
- editor.insertMogrtFromPath(path, tickTime, videoTrackIndex, audioTrackIndex)

Effects
- const chain = await trackItem.getComponentChain()
- chain.getComponentCount() -> number, chain.getComponentAtIndex(index) -> Component
- chain.createAppendComponentAction(component), createInsertComponentAction(component, index), createRemoveComponentAction(component)
- const filter = await ppro.VideoFilterFactory.createComponent("AE.ADBE Mosaic")  (match name)
- ppro.VideoFilterFactory.getMatchNames() (async), getDisplayNames() (async)
- component.getMatchName() (async), component.getDisplayName() (async), component.getParamCount() -> number, component.getParam(index) -> ComponentParam
- param.displayName, param.getStartValue() (async), param.isTimeVarying()
- param.createKeyframe(value) -> Keyframe. keyframe.value and keyframe.position are writable. position is a TickTime: set keyframe.position = ppro.TickTime.createWithSeconds(seconds) before adding the keyframe. A keyframe does have a time.
- param.createAddKeyframeAction(keyframe), param.createRemoveKeyframeAction(tickTime, updateUI), param.createSetTimeVaryingAction(bool)
- param.createSetValueAction(keyframe, safeForPlayback) sets a non-time-varying value
- param.getValueAtTime(tickTime) (async), param.getKeyframePtr(tickTime), param.getKeyframeListAsTickTimes(), param.findNearestKeyframe(tickTime, outTickTime), param.findPreviousKeyframe(tickTime), param.findNextKeyframe(tickTime)
- There is no addKey, setValue, or setValueAtKey. Do not call those.

Tracks and bins
- There is no addVideoTrack, addAudioTrack, or sequence.videoTracks. Read tracks with getVideoTrackCount, getVideoTrack, getAudioTrackCount, and getAudioTrack.
- A new track is created by SequenceEditor.createInsertProjectItemAction or createOverwriteItemAction when the track index is greater than the current track count.
- There is no item.children, createBin(), deleteBin(), or moveBin(). Use folderItem.getItems() and folderItem.createBinAction, createMoveItemAction, and createRemoveItemAction inside lockedAccess and executeTransaction.

Sequences
- sequence.guid identifies a sequence. sequence.getSettings(), getFrameSize(), and getTimebase() are async.
- sequence.close() does not exist. UXP cannot close a sequence tab. Throw new Error("cep2uxp: closing a sequence tab is not available in Premiere UXP") at that point.

Time
- ppro.TickTime.createWithSeconds(seconds), ppro.TickTime.createWithTicks(ticksString), ppro.TickTime.createWithFrameAndFrameRate(frames, frameRate)
- tickTime.seconds, tickTime.ticks

Not available in UXP: app.project, qe, app.enableQE, $.evalFile, BridgeTalk, ExternalObject, app.setSDKEventMessage.
The QE DOM has no UXP equivalent. When a chunk depends on qe, keep the logic that can be expressed with the API above and throw new Error("cep2uxp: <what> is not available in Premiere UXP") for the rest.`;

const PHOTOSHOP = `Photoshop UXP API. Module: const { app, core, action } = require("photoshop");
- app.activeDocument, app.documents
- Every change to a document must run inside await core.executeAsModal(async () => { ... }, { commandName: "Label" }).
- executeAction and ActionDescriptor become await action.batchPlay([{ _obj: "...", ... }], {}).
- Do not emit ExtendScript. Do not invent Photoshop methods.`;

const INDESIGN = `InDesign UXP API. Module: const { app } = require("indesign");
- The InDesign DOM is close to ExtendScript but runs in UXP. Do not load JSX files.
- If you are not sure a method exists, return status blocked.`;

const GENERIC = `This host has no stable public UXP DOM in this tool.
Rewrite CEP utilities (files, links, storage) only. For host document calls, throw new Error("cep2uxp: not available in UXP yet").`;

const RUNTIME = `The migrated plugin ships a runtime at window.cep2uxp (globalThis.cep2uxp in host scripts):
- await cep2uxp.call(path, args) calls a rewritten host function and returns its value. path is a function name such as "getDocName", or an array path such as ["$", "com.example.ext", "getDocName"] for namespaced objects.
- await cep2uxp.evalScript(text) evaluates JavaScript in the host context and awaits the result.
- await cep2uxp.fs.readText(path), writeText(path, text), exists(path), list(path) -> names, mkdir(path), remove(path), rename(from, to), copy(from, to)
- await cep2uxp.fs.tempFolder(), dataFolder(), pluginFolder() -> native folder paths
- await cep2uxp.fs.pickFile({ types: ["json"] }) -> native path or "", pickFolder() -> native path or "", pickSave(suggestedName, { types }) -> native path or ""
- cep2uxp.os.platform() -> "win32" or "darwin", cep2uxp.path.join(...parts), cep2uxp.path.dirname(p), cep2uxp.path.basename(p)
All host scripts from the jsx folder are already loaded by the plugin as rewritten JavaScript. Code that reads a JSX file and passes it to evalScript is no longer needed: replace it with a function that resolves successfully without loading anything.`;

function hostReference(host) {
  if (host.dom === "premierepro") return PREMIERE;
  if (host.dom === "photoshop") return PHOTOSHOP;
  if (host.dom === "indesign") return INDESIGN;
  return GENERIC;
}

module.exports = { hostReference, RUNTIME };
