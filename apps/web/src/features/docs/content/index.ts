import type { DocTopic } from '../lib/doc-types';
import { cicdTopic } from './cicd';
import { dataTopic } from './data';
import { deployTopic } from './deploy';
import { domainsTopic } from './domains';
import { hostTopic } from './host';
import { observabilityTopic } from './observability';
import { panelTopic } from './panel';
import { problemsTopic } from './problems';

export const DOC_TOPICS: DocTopic[] = [
  deployTopic,
  domainsTopic,
  dataTopic,
  observabilityTopic,
  cicdTopic,
  hostTopic,
  problemsTopic,
  panelTopic,
];
