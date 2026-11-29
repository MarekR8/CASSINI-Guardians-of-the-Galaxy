import React from 'react';
import { Composition } from 'remotion';
import config from './config.json';
import { DURATION, EvacuationDemo } from './Demo';

export const RemotionRoot: React.FC = () => (
  <Composition id="EvacuationDemo" component={EvacuationDemo} durationInFrames={DURATION}
    fps={config.fps} width={config.width} height={config.height} />
);
