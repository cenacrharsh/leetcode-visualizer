// input: isConnected = [[1,1,0],[1,1,0],[0,0,1]]
// input: isConnected = [[1,0,0],[0,1,0],[0,0,1]]
// expected: 2
// expected: 3
class Solution {
public:
    int findCircleNum(vector<vector<int>>& isConnected) {
        int n = isConnected.size(), provinces = 0;
        vector<bool> visited(n, false);
        for (int city = 0; city < n; city++) {
            if (!visited[city]) {
                provinces++;
                dfs(isConnected, visited, city);
            }
        }
        return provinces;
    }

    void dfs(vector<vector<int>>& isConnected, vector<bool>& visited, int city) {
        visited[city] = true;
        for (int other = 0; other < isConnected.size(); other++) {
            if (isConnected[city][other] && !visited[other]) dfs(isConnected, visited, other);
        }
    }
};
