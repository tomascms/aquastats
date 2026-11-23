// Gerado por ml/tests/test_export6.py (ATUALIZA_FIXTURE=1): trim de export6.export(9001, n_atletas=2, dias=48), zona-dn.
import type { Dataset } from "./backtest";

export const G6_FIXTURE: Dataset = {
 "kind": "synthetic",
 "label": "gerador 6.0, semente 9001, zona-dn",
 "athletes": [
  {
   "id": "g6-a000",
   "group": "grupo-2",
   "wellness": [],
   "dateOfBirth": "2010-09-01"
  },
  {
   "id": "g6-a001",
   "group": "grupo-1",
   "wellness": [],
   "dateOfBirth": "2010-09-01"
  }
 ],
 "workouts": [
  {
   "id": "g6-a000-s29",
   "title": "",
   "date": "2025-10-15",
   "shift": "morning",
   "course": "scm",
   "athleteIds": [
    "g6-a000"
   ],
   "blocks": [
    {
     "id": "r1",
     "type": "main",
     "rounds": 1,
     "noSendOff": false,
     "segments": [
      {
       "reps": 3,
       "distanceM": 100,
       "intensity": "A3",
       "sendOffSeconds": 130,
       "fromBlock": false,
       "gear": [],
       "details": [],
       "splitMarks": [],
       "stroke": "back"
      }
     ],
     "betweenRounds": null
    },
    {
     "id": "r2",
     "type": "main",
     "rounds": 1,
     "noSendOff": false,
     "segments": [
      {
       "reps": 4,
       "distanceM": 200,
       "intensity": "A1",
       "sendOffSeconds": 160,
       "fromBlock": false,
       "gear": [],
       "details": [],
       "splitMarks": [],
       "stroke": "free"
      }
     ],
     "betweenRounds": null
    },
    {
     "id": "r3",
     "type": "main",
     "rounds": 1,
     "noSendOff": false,
     "segments": [
      {
       "reps": 2,
       "distanceM": 50,
       "intensity": "A1",
       "sendOffSeconds": 45,
       "fromBlock": false,
       "gear": [],
       "details": [],
       "splitMarks": [],
       "stroke": "free"
      }
     ],
     "betweenRounds": null
    }
   ]
  },
  {
   "id": "g6-a001-s34",
   "title": "",
   "date": "2025-10-17",
   "shift": "afternoon",
   "course": "scm",
   "athleteIds": [
    "g6-a001"
   ],
   "blocks": [
    {
     "id": "r1",
     "type": "main",
     "rounds": 1,
     "noSendOff": false,
     "segments": [
      {
       "reps": 4,
       "distanceM": 400,
       "intensity": "A1",
       "sendOffSeconds": 280,
       "fromBlock": false,
       "gear": [],
       "details": [],
       "splitMarks": [],
       "stroke": "free"
      }
     ],
     "betweenRounds": null
    },
    {
     "id": "r2",
     "type": "main",
     "rounds": 1,
     "noSendOff": false,
     "segments": [
      {
       "reps": 3,
       "distanceM": 200,
       "intensity": "A3",
       "sendOffSeconds": 185,
       "fromBlock": false,
       "gear": [],
       "details": [],
       "splitMarks": [],
       "stroke": "free"
      }
     ],
     "betweenRounds": null
    },
    {
     "id": "r3",
     "type": "main",
     "rounds": 1,
     "noSendOff": false,
     "segments": [
      {
       "reps": 3,
       "distanceM": 200,
       "intensity": "A3",
       "sendOffSeconds": 165,
       "fromBlock": false,
       "gear": [],
       "details": [],
       "splitMarks": [],
       "stroke": "free"
      }
     ],
     "betweenRounds": null
    }
   ]
  }
 ],
 "timeLogs": [
  {
   "id": "g6-a000-s29-r1-2",
   "workoutId": "g6-a000-s29",
   "blockId": "r1",
   "athleteId": "g6-a000",
   "repNumber": 2,
   "mm": 1,
   "ss": 10,
   "cc": 51,
   "stroke": "back",
   "pending": false,
   "recordedAt": "2025-10-15T00:00:00.000Z",
   "splits": []
  },
  {
   "id": "g6-a000-s29-r1-3",
   "workoutId": "g6-a000-s29",
   "blockId": "r1",
   "athleteId": "g6-a000",
   "repNumber": 3,
   "mm": 1,
   "ss": 10,
   "cc": 53,
   "stroke": "back",
   "pending": false,
   "recordedAt": "2025-10-15T00:00:00.000Z",
   "splits": []
  },
  {
   "id": "g6-a000-s29-r2-4",
   "workoutId": "g6-a000-s29",
   "blockId": "r2",
   "athleteId": "g6-a000",
   "repNumber": 4,
   "mm": 2,
   "ss": 19,
   "cc": 80,
   "stroke": "free",
   "pending": false,
   "recordedAt": "2025-10-15T00:00:00.000Z",
   "splits": []
  },
  {
   "id": "g6-a000-s29-r3-1",
   "workoutId": "g6-a000-s29",
   "blockId": "r3",
   "athleteId": "g6-a000",
   "repNumber": 1,
   "mm": 0,
   "ss": 32,
   "cc": 25,
   "stroke": "free",
   "pending": false,
   "recordedAt": "2025-10-15T00:00:00.000Z",
   "splits": []
  },
  {
   "id": "g6-a000-s29-r3-2",
   "workoutId": "g6-a000-s29",
   "blockId": "r3",
   "athleteId": "g6-a000",
   "repNumber": 2,
   "mm": 0,
   "ss": 33,
   "cc": 1,
   "stroke": "free",
   "pending": false,
   "recordedAt": "2025-10-15T00:00:00.000Z",
   "splits": []
  },
  {
   "id": "g6-a001-s34-r1-1",
   "workoutId": "g6-a001-s34",
   "blockId": "r1",
   "athleteId": "g6-a001",
   "repNumber": 1,
   "mm": 4,
   "ss": 28,
   "cc": 70,
   "stroke": "free",
   "pending": false,
   "recordedAt": "2025-10-17T00:00:00.000Z",
   "splits": []
  },
  {
   "id": "g6-a001-s34-r1-2",
   "workoutId": "g6-a001-s34",
   "blockId": "r1",
   "athleteId": "g6-a001",
   "repNumber": 2,
   "mm": 4,
   "ss": 29,
   "cc": 78,
   "stroke": "free",
   "pending": false,
   "recordedAt": "2025-10-17T00:00:00.000Z",
   "splits": []
  },
  {
   "id": "g6-a001-s34-r1-4",
   "workoutId": "g6-a001-s34",
   "blockId": "r1",
   "athleteId": "g6-a001",
   "repNumber": 4,
   "mm": 4,
   "ss": 33,
   "cc": 0,
   "stroke": "free",
   "pending": false,
   "recordedAt": "2025-10-17T00:00:00.000Z",
   "splits": []
  },
  {
   "id": "g6-a001-s34-r2-1",
   "workoutId": "g6-a001-s34",
   "blockId": "r2",
   "athleteId": "g6-a001",
   "repNumber": 1,
   "mm": 2,
   "ss": 12,
   "cc": 40,
   "stroke": "free",
   "pending": false,
   "recordedAt": "2025-10-17T00:00:00.000Z",
   "splits": []
  },
  {
   "id": "g6-a001-s34-r2-3",
   "workoutId": "g6-a001-s34",
   "blockId": "r2",
   "athleteId": "g6-a001",
   "repNumber": 3,
   "mm": 2,
   "ss": 13,
   "cc": 80,
   "stroke": "free",
   "pending": false,
   "recordedAt": "2025-10-17T00:00:00.000Z",
   "splits": []
  },
  {
   "id": "g6-a001-s34-r3-2",
   "workoutId": "g6-a001-s34",
   "blockId": "r3",
   "athleteId": "g6-a001",
   "repNumber": 2,
   "mm": 2,
   "ss": 15,
   "cc": 30,
   "stroke": "free",
   "pending": false,
   "recordedAt": "2025-10-17T00:00:00.000Z",
   "splits": []
  },
  {
   "id": "g6-a001-s34-r3-3",
   "workoutId": "g6-a001-s34",
   "blockId": "r3",
   "athleteId": "g6-a001",
   "repNumber": 3,
   "mm": 2,
   "ss": 15,
   "cc": 0,
   "stroke": "free",
   "pending": false,
   "recordedAt": "2025-10-17T00:00:00.000Z",
   "splits": []
  }
 ],
 "races": [
  {
   "athleteId": "g6-a001",
   "date": "2025-10-18",
   "distanceM": 100,
   "stroke": "breast",
   "course": "scm",
   "timeS": 75.21
  }
 ]
};
