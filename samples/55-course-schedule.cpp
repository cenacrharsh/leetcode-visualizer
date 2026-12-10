// input: numCourses = 4, prerequisites = [[1,0],[2,0],[3,1],[3,2]]
// input: numCourses = 2, prerequisites = [[1,0],[0,1]]
// expected: true
// expected: false
class Solution {
public:
    bool canFinish(int numCourses, vector<vector<int>>& prerequisites) {
        vector<vector<int>> adj(numCourses);
        vector<int> indegree(numCourses, 0);
        for (auto& p : prerequisites) {
            adj[p[1]].push_back(p[0]);  // take p[1] before p[0]
            indegree[p[0]]++;
        }
        queue<int> q;
        for (int c = 0; c < numCourses; c++) if (indegree[c] == 0) q.push(c);
        int taken = 0;
        while (!q.empty()) {
            int course = q.front();
            q.pop();
            taken++;
            for (int next : adj[course]) {
                if (--indegree[next] == 0) q.push(next);
            }
        }
        return taken == numCourses;
    }
};
