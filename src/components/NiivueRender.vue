<template>
    <div id="app">
        <div id="canvas-container">
            <canvas id="gl">Your system doesn't support canvas</canvas>
        </div>
        <div class="bottom-bar">
            <div class="tooltip">
                <ToolTip :tip="tip">Controls</ToolTip>
            </div>
            <div class="zoom">
                    Zoom: <input type="range" min="0.01" max="0.5" step="0.01" v-model="zoom" @input="changeZoom"/>
            </div>
            <label v-if="dataStore.getBundleType in decimation">
                Streamlines:
                <select id="decimation" v-model="decimation[dataStore.getBundleType]">
                    <option :value="1">All</option>
                    <option v-for="n in [2, 4, 8, 16]" :value="n" :key="n">1 in {{ n }}</option>
                </select>
            </label>
            <div v-if="isLoadingTrx">
                Loading Trx...
            </div>
            <button id="download" @click = "downloadNifti" >Download NIFTI file</button>
            <button id="download" @click = "downloadTrx" v-if="dataStore.getBundleType == 'trx'">Download TRX file</button>
        </div>
    </div>
</template>


<script setup>
import ToolTip from './ToolTip.vue';
import {NiiVue, SLICE_TYPE} from '@niivue/niivue'
import {onMounted,watch,ref,reactive} from 'vue';

import { useDataStore } from '../utilites/dataStore.js'

const dataStore = useDataStore()

var nv = null
var zoom = 0.1
const tip = "C = Cycle Clip Plane | V = Cycle Slice Type | H,L,J,K = rotation | Scroll = move clip plane | Right Click = rotate clip plain | Left Click = rotate camera"

function init(){
    nv = null;
    nv = new NiiVue({
        backend: 'webgpu', // falls back to WebGL2
        is3DCrosshairVisible: true,
        backgroundColor: [1, 1, 1, 1],
        clipPlaneColor: [0.5, 0.5, 0.5, 0.5],
        sliceType: SLICE_TYPE.MULTIPLANAR,
        isKeyboardShortcutEnabled: true,
        isViewModeHotKeyEnabled: true,
    });
    nv.attachTo("gl");
    nv.setClipPlane([-0.1, 270, 0])
}

function downloadTrx(){
    if(dataStore.getTrxUrl){
        window.open(dataStore.getTrxUrl)
    }
}

function downloadNifti(){
    window.open(dataStore.getScanLink)
}

onMounted(() => {
    init();
});

function changeZoom(){
      nv.scaleMultiplier = zoom*10;
}
const isLoadingTrx = ref(false);

// NiiVue 1.x draws streamlines as cylinders: use the fewest sides, and by default every
// 4th streamline of whole-brain TRX files (~15M points), to limit GPU memory.
const FIBER_SIDES = 3
const decimation = reactive({trx: 4, trk: 1})
// Default lighting makes bundles much darker than their configured colors
const BRIGHT = {ambient: 0.7, specular: 0}

// Also called after each load, as the selection may change while a file loads
function applyTrkDecimation(){
    if(dataStore.getBundleType != "trk") return
    nv.meshes.forEach((mesh, i) => {
        if(mesh.tractOptions.decimation !== decimation.trk){
            nv.setTractOptions(i, {decimation: decimation.trk})
        }
    })
}
watch(() => decimation.trk, applyTrkDecimation)
watch(() => decimation.trx, updateTrxBundles)

var trxRequest = null // identifies the TRX file loaded or loading

async function loadTrxFile(url){
    const request = trxRequest = {url}
    console.log("loading trx")
    isLoadingTrx.value = true;
    dataStore.selectedBundles = dataStore.getBundleNames
    try {
        await nv.loadMeshes([{url, ...BRIGHT, tractOptions: {
            fiberSides: FIBER_SIDES, decimation: decimation.trx, groupColors: selectedGroupColors()
        }}])
    } catch(err) {
        if(request === trxRequest){
            trxRequest = null // let the next scan change retry
            isLoadingTrx.value = false;
        }
        throw err
    }
    if(request !== trxRequest) return
    isLoadingTrx.value = false;
    updateTrxBundles()
    console.log("loaded trx")
}

function selectedGroupColors(){
    return Object.fromEntries(dataStore.getTrxBundles
        .filter(({name}) => dataStore.getSelectedBundleNames.includes(name))
        .map(({group, rgba255}) => [group, rgba255]))
}

function updateTrxBundles(){
    const mesh = nv.meshes[0]
    if(!trxRequest || mesh?.url !== trxRequest.url) return
    const groupColors = selectedGroupColors()
    // NiiVue shows every streamline when groupColors is empty
    const visible = Object.keys(groupColors).length > 0
    // Rebuilding a whole-brain mesh is slow, so skip it when hidden or unchanged
    const isStale = mesh.tractOptions.decimation !== decimation.trx
        || JSON.stringify(groupColors) !== JSON.stringify(mesh.tractOptions.groupColors)
    if(visible && isStale){
        nv.setTractOptions(0, {groupColors, decimation: decimation.trx})
    }
    if(visible !== mesh.visible) nv.setMesh(0, {visible})
}

var isSyncingTrks = false

// Load and remove meshes until the scene matches the selected bundles
async function syncTrkBundles(){
    const removeUnselected = () => {
        const urls = dataStore.getTrks?.map(({url}) => url)
        if(!urls) return
        for(let i = nv.meshes.length - 1; i >= 0; i--){
            if(!urls.includes(nv.meshes[i].url)) nv.removeMesh(i)
        }
    }
    removeUnselected()
    if(isSyncingTrks) return // the running loop picks up the change
    isSyncingTrks = true
    const failed = new Set()
    let next
    while((next = dataStore.getTrks?.find(({url}) => !failed.has(url) && !nv.meshes.some(mesh => mesh.url === url)))){
        const {url, rgba255} = next
        try {
            await nv.addMesh({url, ...BRIGHT, tractOptions: {
                colorBy: 'fixed', fixedColor: rgba255, fiberSides: FIBER_SIDES, decimation: decimation.trk
            }})
        } catch(err) {
            console.error(err)
            failed.add(url)
        }
        removeUnselected()
        applyTrkDecimation()
    }
    isSyncingTrks = false
}

watch(() => dataStore.getSelectedBundleNames, updateTrxBundles)

watch(() => dataStore.getTrks, syncTrkBundles)

watch(() => dataStore.getScanLink, async (link) => {
    if(!link) return
    await nv.loadVolumes([{ url: link, colormap: "gray"}])
    if(link !== dataStore.getScanLink) return
    if(dataStore.getBundleType == "trx"){
        const url = dataStore.getTrxUrl
        if(url && url !== trxRequest?.url) await loadTrxFile(url)
    }
})

watch([() => dataStore.getSubject, () => dataStore.getSession], () => {
    trxRequest = null
    isLoadingTrx.value = false
    // Unlike removeAllMeshes and removeAllVolumes, these also cancel pending loads
    nv.loadMeshes([])
    nv.loadVolumes([])
})

</script>

<style scoped>
#app{
    display: grid;
}
#canvas-container{
    width: 110vh;
    height: 93vh;
}
#gl{
    display: block;
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    border: black 1px solid;
}
.bottom-bar{
    display: flex;
    align-items: center;
    justify-content: space-between;
}
</style>