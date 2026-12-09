// input: candidates = [2,3,6,7], target = 7
// input: candidates = [2], target = 1
// expected: [[2,2,3],[7]]
// expected: []
class Solution {
public:
    vector<vector<int>> combinationSum(vector<int>& candidates, int target) {
        vector<vector<int>> result;
        vector<int> path;
        dfs(candidates, 0, target, path, result);
        return result;
    }

    void dfs(vector<int>& candidates, int start, int remaining, vector<int>& path, vector<vector<int>>& result) {
        if (remaining == 0) {
            result.push_back(path);
            return;
        }
        for (int i = start; i < candidates.size(); i++) {
            if (candidates[i] > remaining) continue;
            path.push_back(candidates[i]);
            dfs(candidates, i, remaining - candidates[i], path, result);
            path.pop_back();
        }
    }
};
