import { greet } from './greet.ts';

// policy:GREET-001
if (greet('길동') !== '안녕하세요, 길동님.') throw new Error('greet');
