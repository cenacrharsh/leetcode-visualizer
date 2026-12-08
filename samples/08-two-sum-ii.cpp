// input: numbers = [2,7,11,15], target = 9
// expected: [1,2]
class Solution {
public:
    vector<int> twoSum(vector<int>& numbers, int target) {
        int i = 0, j = numbers.size() - 1;
        while (i < j) {
            int sum = numbers[i] + numbers[j];
            if (sum == target) return {i + 1, j + 1};
            if (sum < target) i++;
            else j--;
        }
        return {};
    }
};
