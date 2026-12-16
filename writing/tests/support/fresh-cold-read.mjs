import { readFileSync } from 'node:fs';
import { readStageTrialSpeechFromWork } from '../../dist/domain/stage-speech.js';

const work = JSON.parse(readFileSync(process.argv[2], 'utf8'));
process.stdout.write(JSON.stringify(readStageTrialSpeechFromWork(work, process.argv[3])));
