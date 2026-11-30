import mongoose, { Schema } from 'mongoose';

export interface HostMetricDoc {
  ts: Date;
  meta: { host: string };
  cpu: {
    totalPercent: number;
    userPercent: number;
    systemPercent: number;
    iowaitPercent: number;
    cores: number;
    perCorePercent: number[];
  };
  memory: {
    totalBytes: number;
    usedBytes: number;
    availableBytes: number;
    cachedBytes: number;
    shmemBytes: number;
    usedPercent: number;
    swapTotalBytes: number;
    swapUsedBytes: number;
  };
  load: {
    load1: number;
    load5: number;
    load15: number;
  };
  disk: {
    mount: string;
    totalBytes: number;
    usedBytes: number;
    availableBytes: number;
    usedPercent: number;
  };
  diskIo?: {
    readBytesPerSec: number;
    writeBytesPerSec: number;
    readIops: number;
    writeIops: number;
    ioBusyPercent: number;
  };
  network: {
    rxBytesPerSec: number;
    txBytesPerSec: number;
  };
  keepalive: {
    active: boolean;
    ramReservedMb: number;
    cpuBurnActive: boolean;
  };
}

const HostMetricSchema = new Schema<HostMetricDoc>(
  {
    ts: { type: Date, required: true },
    meta: {
      host: { type: String, required: true },
    },
    cpu: {
      totalPercent: { type: Number, required: true },
      userPercent: { type: Number, required: true },
      systemPercent: { type: Number, required: true },
      iowaitPercent: { type: Number, required: true },
      cores: { type: Number, required: true },
      perCorePercent: { type: [Number], required: true },
    },
    memory: {
      totalBytes: { type: Number, required: true },
      usedBytes: { type: Number, required: true },
      availableBytes: { type: Number, required: true },
      cachedBytes: { type: Number, required: true },
      shmemBytes: { type: Number, required: true },
      usedPercent: { type: Number, required: true },
      swapTotalBytes: { type: Number, required: true },
      swapUsedBytes: { type: Number, required: true },
    },
    load: {
      load1: { type: Number, required: true },
      load5: { type: Number, required: true },
      load15: { type: Number, required: true },
    },
    disk: {
      mount: { type: String, required: true },
      totalBytes: { type: Number, required: true },
      usedBytes: { type: Number, required: true },
      availableBytes: { type: Number, required: true },
      usedPercent: { type: Number, required: true },
    },
    diskIo: {
      readBytesPerSec: { type: Number },
      writeBytesPerSec: { type: Number },
      readIops: { type: Number },
      writeIops: { type: Number },
      ioBusyPercent: { type: Number },
    },
    network: {
      rxBytesPerSec: { type: Number, required: true },
      txBytesPerSec: { type: Number, required: true },
    },
    keepalive: {
      active: { type: Boolean, required: true },
      ramReservedMb: { type: Number, required: true },
      cpuBurnActive: { type: Boolean, required: true },
    },
  },
  {
    collection: 'host_metrics',
    timeseries: {
      timeField: 'ts',
      metaField: 'meta',
      granularity: 'minutes',
    },
    expireAfterSeconds: 30 * 24 * 60 * 60,
    versionKey: false,
  },
);

export const HostMetricModel =
  (mongoose.models.HostMetric as mongoose.Model<HostMetricDoc> | undefined) ??
  mongoose.model<HostMetricDoc>('HostMetric', HostMetricSchema);
