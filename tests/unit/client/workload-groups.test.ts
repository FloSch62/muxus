import { describe, expect, it } from 'vitest';
import type { ContainerInfo, HostEnvironment, KubernetesPod } from '@muxus/shared';
import type { HostEnvironmentsEntry } from '../../../client/src/state/environments.js';
import {
  containerFailed, containerGroup, domainGroup, guestGroup, hostsForTool, idleTool, podGroups, workloadHost, workloadTools, workloadToolView,
} from '../../../client/src/workload-groups.js';

const host = (key: string, ...environments: HostEnvironment[]): HostEnvironmentsEntry => ({
  key, label: key, status: 'ready', automatic: true, environments, problems: [],
});
const container: ContainerInfo = {
  id: 'one', name: 'db', image: 'postgres', ports: [], status: 'Exited (0)', state: 'exited',
};
const docker = (...containers: ContainerInfo[]): HostEnvironment => ({ kind: 'containers', runtime: 'docker', containers });

describe('Workloads navigation', () => {
  it('starts on a populated tool and respects an explicit choice, including the index', () => {
    const hosts = [host('local', docker(), { kind: 'kubernetes', contexts: ['dev'] })];
    const tools = workloadTools(hosts);
    expect(workloadToolView(tools, hosts)).toBe('kubernetes');
    expect(workloadToolView(tools, hosts, 'docker')).toBe('docker');
    expect(workloadToolView(tools, hosts, 'all')).toBe('all');
  });

  it('falls back to an available tab when a host disconnects', () => {
    const hosts = [host('local', docker())];
    expect(workloadToolView(workloadTools(hosts), hosts, 'rex')).toBe('docker');
    expect(workloadToolView([], [], 'docker')).toBe('all');
  });

  it('prefers a host with workloads unless a host was chosen explicitly', () => {
    const local = host('local', docker());
    const web = host('web', docker(container));
    expect(workloadHost([local, web])).toBe(web);
    expect(workloadHost([local, web], 'local')).toBe(local);
    expect(workloadHost([local], 'web')).toBe(local);
    expect(workloadHost([])).toBeUndefined();
  });

  it('keeps stopped containers discoverable and counts lab nodes only under Containerlab', () => {
    expect(idleTool(docker(container))).toBe(false);
    expect(idleTool(docker({ ...container, containerlab: { lab: 'demo', node: 'r1', kind: 'linux' } }))).toBe(true);
    expect(idleTool({ kind: 'kubernetes', contexts: ['cluster'] })).toBe(false);
    expect(idleTool({ kind: 'libvirt', domains: [] })).toBe(true);
  });

  it('offers each tool once and keeps discovery errors under the affected tool', () => {
    const local = host('local', { kind: 'kubernetes', contexts: ['dev'] }, docker());
    const web = host('web', docker(container), { kind: 'containers', runtime: 'podman', containers: [] });
    const db = host('db');
    db.problems.push({ provider: 'docker', message: 'Access denied' });
    const hosts = [local, web, db];
    expect(workloadTools(hosts)).toEqual(['docker', 'podman', 'kubernetes', 'ports']);
    expect(workloadTools([db])).toEqual(['docker', 'ports']);
    expect(hostsForTool(hosts, 'docker')).toEqual(hosts);
    expect(hostsForTool(hosts, 'podman')).toEqual([web]);
    expect(hostsForTool(hosts, 'kubernetes')).toEqual([local]);
  });

  it('keeps ports available during a refresh and skips hosts that have never been read or went offline', () => {
    const ready = host('ready');
    const loading = { ...host('loading'), status: 'loading' as const };
    const refreshing = { ...loading, sampledAt: 100 };
    const offline = { ...ready, status: 'offline' as const, sampledAt: 100 };
    expect(workloadTools([loading, offline])).toEqual([]);
    expect(hostsForTool([ready, loading, refreshing, offline], 'ports')).toEqual([ready, refreshing]);
  });
});

describe('Inactive workload groups', () => {
  it('folds ordinary stops and keeps failed exits and transitions visible', () => {
    expect(containerGroup(container)).toBe('Stopped containers');
    expect(containerGroup({ ...container, state: 'stopped' })).toBe('Stopped containers');
    const failed = { ...container, status: 'Exited (137) 2 hours ago' };
    expect(containerFailed(failed)).toBe(true);
    expect(containerGroup(failed)).toBeUndefined();
    for (const state of ['running', 'paused', 'restarting', 'created', 'dead', 'unknown']) {
      expect(containerGroup({ ...container, state })).toBeUndefined();
    }
  });

  it('separates completed pods by namespace and leaves failures with their workload', () => {
    const pod: KubernetesPod = {
      name: 'backup-abc', namespace: 'prod', phase: 'Succeeded', ready: '0/1', restarts: 0,
      owner: { kind: 'Job', name: 'backup' }, containers: ['app'],
    };
    const failed = { ...pod, name: 'backup-def', phase: 'Failed' };
    const other = { ...pod, namespace: 'test' };
    const groups = [...podGroups([pod, failed, other]).values()];
    expect(groups).toMatchObject([
      { label: 'backup', completed: false, pods: [failed] },
      { label: 'Completed pods', completed: true, namespace: 'prod', pods: [pod] },
      { label: 'Completed pods', completed: true, namespace: 'test', pods: [other] },
    ]);
  });

  it('keeps templates separate and leaves paused or crashed machines in view', () => {
    const guest = { vmid: 101, type: 'qemu' as const, name: 'ubuntu', status: 'stopped' };
    expect(guestGroup(guest)).toBe('Stopped guests');
    expect(guestGroup({ ...guest, template: true })).toBe('Templates');
    expect(guestGroup({ ...guest, status: 'paused' })).toBeUndefined();
    expect(domainGroup({ name: 'db', state: 'shut off' })).toBe('Shut off VMs');
    for (const state of ['running', 'crashed', 'paused', 'in shutdown', 'unknown']) {
      expect(domainGroup({ name: 'db', state })).toBeUndefined();
    }
  });
});
